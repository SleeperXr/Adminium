//! # Generic Timed Cache for Telemetry Queries
//!
//! Provides a thread-safe in-memory cache with configurable TTL (time-to-live)
//! for caching PowerShell and WMI telemetry responses.

use std::future::Future;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub struct TimedCache<T> {
    ttl: Duration,
    inner: Mutex<Option<(Instant, T)>>,
    /// Held while a value is being fetched, see [`TimedCache::get_or_refresh`].
    refresh: tokio::sync::Mutex<()>,
}

impl<T: Clone> TimedCache<T> {
    pub const fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            inner: Mutex::new(None),
            refresh: tokio::sync::Mutex::const_new(()),
        }
    }

    /// Returns the cached value or fetches it, running at most one fetch at a time.
    ///
    /// A cold start asked for the system info three times at once; each call
    /// missed the empty cache and spawned the same ~3 s PowerShell script, and
    /// the three copies slowed each other down to ~5 s. Callers that arrive
    /// while a fetch is running now wait for it and share its result.
    ///
    /// A `force` caller only shares a fetch that started after it asked: a
    /// refresh right after applying an IP profile must not be answered by a
    /// query that read the adapters before the change.
    pub async fn get_or_refresh<E, Fut>(
        &self,
        force: bool,
        fetch: impl FnOnce() -> Fut,
    ) -> Result<T, E>
    where
        Fut: Future<Output = Result<T, E>>,
    {
        let asked_at = Instant::now();
        if !force {
            if let Some(cached) = self.get() {
                return Ok(cached);
            }
        }
        let _refreshing = self.refresh.lock().await;
        let shared = if force {
            self.get_fetched_since(asked_at)
        } else {
            self.get()
        };
        if let Some(value) = shared {
            return Ok(value);
        }
        // Stamped with the start of the fetch, so the age reflects when the data was read.
        let started = Instant::now();
        let value = fetch().await?;
        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some((started, value.clone()));
        }
        Ok(value)
    }

    fn get_fetched_since(&self, since: Instant) -> Option<T> {
        let guard = self.inner.lock().ok()?;
        match *guard {
            Some((timestamp, ref val)) if timestamp >= since => Some(val.clone()),
            _ => None,
        }
    }

    pub fn get(&self) -> Option<T> {
        if let Ok(guard) = self.inner.lock() {
            if let Some((timestamp, ref val)) = *guard {
                if timestamp.elapsed() < self.ttl {
                    return Some(val.clone());
                }
            }
        }
        None
    }

    pub fn set(&self, val: T) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some((Instant::now(), val));
        }
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_timed_cache_get_set() {
        let cache: TimedCache<String> = TimedCache::new(Duration::from_secs(10));
        assert_eq!(cache.get(), None);

        cache.set("hello".to_string());
        assert_eq!(cache.get(), Some("hello".to_string()));

        cache.clear();
        assert_eq!(cache.get(), None);
    }

    #[tokio::test]
    async fn concurrent_callers_share_one_fetch() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static CACHE: TimedCache<u32> = TimedCache::new(Duration::from_secs(60));
        static FETCHES: AtomicUsize = AtomicUsize::new(0);

        let fetch = || async {
            FETCHES.fetch_add(1, Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(50)).await;
            Ok::<_, String>(7)
        };
        let (a, b, c) = tokio::join!(
            CACHE.get_or_refresh(false, fetch),
            CACHE.get_or_refresh(false, fetch),
            CACHE.get_or_refresh(false, fetch),
        );
        assert_eq!((a, b, c), (Ok(7), Ok(7), Ok(7)));
        assert_eq!(FETCHES.load(Ordering::SeqCst), 1);

        // A force refresh does not reuse data read before it asked.
        assert_eq!(CACHE.get_or_refresh(true, fetch).await, Ok(7));
        assert_eq!(FETCHES.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn force_caller_waiting_on_an_older_fetch_fetches_again() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static CACHE: TimedCache<usize> = TimedCache::new(Duration::from_secs(60));
        static FETCHES: AtomicUsize = AtomicUsize::new(0);

        let fetch = || async {
            let n = FETCHES.fetch_add(1, Ordering::SeqCst) + 1;
            tokio::time::sleep(Duration::from_millis(50)).await;
            Ok::<_, String>(n)
        };
        let late_force = async {
            tokio::time::sleep(Duration::from_millis(10)).await;
            CACHE.get_or_refresh(true, fetch).await
        };
        let (first, forced) = tokio::join!(CACHE.get_or_refresh(false, fetch), late_force);
        assert_eq!(first, Ok(1));
        assert_eq!(forced, Ok(2));
    }

    #[test]
    fn test_timed_cache_expiration() {
        let cache: TimedCache<i32> = TimedCache::new(Duration::from_millis(10));
        cache.set(42);
        assert_eq!(cache.get(), Some(42));

        std::thread::sleep(Duration::from_millis(20));
        assert_eq!(cache.get(), None);
    }
}
