//! # Adoption of UniFi Switches without SSH (Flex Mini and relatives)
//!
//! The USW Flex Mini and a few other small switches and PDUs have no SSH
//! daemon. Port 22 answers, but with TLS: a client that speaks SSH first is
//! dropped without a greeting. The controller (and tools such as the HostiFi
//! Device Discovery Tool) adopt these devices by opening TLS on port 22 and
//! sending one JSON object that carries the inform URL.
//!
//! The exchange was recorded on 2026-11-17 against a factory-reset USW Flex
//! Mini (firmware 2.1.6): TLS 1.2 with a self-signed `ui.com` certificate, one
//! application record from the client, then `close_notify` from both sides.
//! The device answers nothing; whether it took the request shows in the
//! controller, where it appears for adoption.

use super::ssh::SshOutput;
use crate::error::AppError;
use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_rustls::rustls;
use tokio_rustls::rustls::client::danger::{
    HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier,
};
use tokio_rustls::rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use tokio_rustls::rustls::{DigitallySignedStruct, SignatureScheme};

/// The TLS service sits on the SSH port.
pub const ADOPT_PORT: u16 = 22;

/// Models that are adopted over TLS instead of SSH, by the short name they
/// report in discovery (field 0x15): Flex Mini (1st and 2nd generation),
/// Flex 2.5G, the small Ethernet switches and the USP power distribution
/// units. The same list the HostiFi tool uses.
pub const TLS_ADOPT_MODELS: &[&str] = &[
    "USMINI", "USM8P60", "USM8P", "USM8P210", "USMINI2", "USM25G5", "USWED5", "USWED35", "USM25G8",
    "USM25G8P", "UPS23", "UPS24", "UPS25", "UPS26", "UPSPROUS",
];

/// The key every UniFi device uses before it is adopted. Publicly known; the
/// controller replaces it with a per-device key during adoption.
const FACTORY_AUTHKEY: &str = "ba86f2bbe107c7c57eb5f2690775c712";
/// Factory login, part of the request. The device does not ask for the
/// technician's credentials on this route.
const FACTORY_LOGIN: &str = "ubnt";
const TIMEOUT: Duration = Duration::from_secs(8);

pub fn is_tls_adopt_model(model: &str) -> bool {
    let model = model.trim();
    TLS_ADOPT_MODELS
        .iter()
        .any(|known| known.eq_ignore_ascii_case(model))
}

/// `0C-EA-14-00-20-F7` → `0c:ea:14:00:20:f7`, the form the device expects.
pub fn normalize_mac(mac: &str) -> Result<String, AppError> {
    let digits: String = mac
        .trim()
        .chars()
        .filter(|c| !matches!(c, ':' | '-'))
        .collect();
    if digits.len() != 12 || !digits.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::InvalidInput(format!(
            "MAC-Adresse ungültig: {mac:?}"
        )));
    }
    let lower = digits.to_ascii_lowercase();
    Ok(lower
        .as_bytes()
        .chunks(2)
        .map(|pair| String::from_utf8_lossy(pair).into_owned())
        .collect::<Vec<_>>()
        .join(":"))
}

#[derive(Serialize)]
struct AdoptRequest<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    mac: &'a str,
    device_type: &'static str,
    ip: String,
    port: u16,
    username: &'static str,
    password: &'static str,
    url: &'a str,
    authkey: &'static str,
    key: Option<&'static str>,
}

/// The JSON object the device expects, field order as the controller sends it.
/// `mac` must already be normalized, see [`normalize_mac`].
pub fn adopt_request(mac: &str, ip: IpAddr, url: &str) -> Vec<u8> {
    let request = AdoptRequest {
        kind: "adopt",
        mac,
        device_type: "usw",
        ip: ip.to_string(),
        port: ADOPT_PORT,
        username: FACTORY_LOGIN,
        password: FACTORY_LOGIN,
        url,
        authkey: FACTORY_AUTHKEY,
        key: None,
    };
    serde_json::to_vec(&request).expect("a struct of strings and numbers always serializes")
}

/// The device's certificate is self-signed and generated on the device, so
/// there is nothing to check it against; its fingerprint is reported instead.
/// The handshake signatures are still verified, so the key in the certificate
/// is the one that took part in the handshake.
#[derive(Debug)]
struct AcceptDeviceCertificate {
    provider: Arc<rustls::crypto::CryptoProvider>,
    fingerprint: Arc<Mutex<Option<String>>>,
}

impl ServerCertVerifier for AcceptDeviceCertificate {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, rustls::Error> {
        let digest = Sha256::digest(end_entity.as_ref());
        let encoded = base64::engine::general_purpose::STANDARD_NO_PAD.encode(digest);
        if let Ok(mut slot) = self.fingerprint.lock() {
            *slot = Some(format!("SHA256:{encoded}"));
        }
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls12_signature(
            message,
            cert,
            dss,
            &self.provider.signature_verification_algorithms,
        )
    }

    fn verify_tls13_signature(
        &self,
        message: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, rustls::Error> {
        rustls::crypto::verify_tls13_signature(
            message,
            cert,
            dss,
            &self.provider.signature_verification_algorithms,
        )
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider
            .signature_verification_algorithms
            .supported_schemes()
    }
}

/// Sends the adopt request for `url` to the device at `address`.
///
/// `url` must come from [`super::ssh::inform_url`].
pub async fn adopt(address: SocketAddr, mac: &str, url: &str) -> Result<SshOutput, AppError> {
    let mac = normalize_mac(mac)?;
    let host = address.ip();
    let request = adopt_request(&mac, host, url);

    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let fingerprint = Arc::new(Mutex::new(None));
    let config = rustls::ClientConfig::builder_with_provider(Arc::clone(&provider))
        .with_protocol_versions(&[&rustls::version::TLS12, &rustls::version::TLS13])
        .map_err(|e| AppError::Command(format!("TLS konnte nicht eingerichtet werden: {e}")))?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(AcceptDeviceCertificate {
            provider,
            fingerprint: Arc::clone(&fingerprint),
        }))
        .with_no_client_auth();

    let exchange = async {
        let tcp = TcpStream::connect(address).await?;
        let connector = tokio_rustls::TlsConnector::from(Arc::new(config));
        let mut tls = connector
            .connect(ServerName::IpAddress(host.into()), tcp)
            .await?;
        tls.write_all(&request).await?;
        // close_notify, as the controller does; the device then closes too.
        tls.shutdown().await?;
        let mut rest = Vec::new();
        // Some firmware closes without its own close_notify; that is the
        // normal end here, not a failure.
        let _ = tls.read_to_end(&mut rest).await;
        Ok::<_, std::io::Error>(())
    };

    match tokio::time::timeout(TIMEOUT, exchange).await {
        Err(_) => Err(AppError::Command(format!(
            "{host} hat die Adopt-Anfrage nicht innerhalb von {} s angenommen.",
            TIMEOUT.as_secs()
        ))),
        Ok(Err(err)) => Err(AppError::Command(format!(
            "Adopt-Anfrage an {host} (TLS, Port {}) fehlgeschlagen: {err}",
            address.port()
        ))),
        Ok(Ok(())) => Ok(SshOutput {
            command: format!("adopt {url}   (TLS an Port {}, ohne SSH)", address.port()),
            stdout: format!(
                "Adopt-Anfrage übergeben. Der Switch meldet sich jetzt bei {url} und wartet dort \
                 im Controller auf „Adoptieren“. Hängt er noch an einem anderen Controller, \
                 kann ein Werksreset nötig sein."
            ),
            stderr: String::new(),
            exit_code: None,
            host_key: fingerprint.lock().ok().and_then(|slot| slot.clone()),
            via_tls: true,
        }),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio::sync::oneshot;
    use tokio_rustls::rustls;
    use tokio_rustls::rustls::pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer};

    const URL: &str = "http://192.168.100.1:8080/inform";

    #[test]
    fn the_request_matches_what_the_controller_sends() {
        let ip: IpAddr = "192.168.100.38".parse().unwrap();
        let request = adopt_request("0c:ea:14:00:20:f7", ip, URL);

        assert_eq!(
            String::from_utf8(request).unwrap(),
            r#"{"type":"adopt","mac":"0c:ea:14:00:20:f7","device_type":"usw","ip":"192.168.100.38","port":22,"username":"ubnt","password":"ubnt","url":"http://192.168.100.1:8080/inform","authkey":"ba86f2bbe107c7c57eb5f2690775c712","key":null}"#
        );
    }

    #[test]
    fn macs_are_written_the_way_the_device_expects() {
        assert_eq!(
            normalize_mac("0C-EA-14-00-20-F7").unwrap(),
            "0c:ea:14:00:20:f7"
        );
        assert_eq!(
            normalize_mac(" 0C:EA:14:00:20:F7 ").unwrap(),
            "0c:ea:14:00:20:f7"
        );
        for bad in ["", "0c:ea:14", "zz:ea:14:00:20:f7", "0c:ea:14:00:20:f7:00"] {
            assert_eq!(normalize_mac(bad).expect_err(bad).kind(), "InvalidInput");
        }
    }

    #[test]
    fn only_the_ssh_less_models_take_the_tls_route() {
        for model in ["USMINI", "usmini", "USMINI2", "USM25G5", "UPSPROUS"] {
            assert!(is_tls_adopt_model(model), "{model}");
        }
        for model in ["U6-Lite", "US8P150", "UDRULT", ""] {
            assert!(!is_tls_adopt_model(model), "{model}");
        }
    }

    /// A TLS server standing in for the switch: TLS 1.2 only, self-signed
    /// certificate. Connections that do not complete a TLS handshake (an SSH
    /// client, say) are dropped, like the device does; the payload of the
    /// first TLS session is handed over.
    pub(crate) async fn start_switch() -> (SocketAddr, oneshot::Receiver<Vec<u8>>) {
        let rcgen::CertifiedKey { cert, key_pair } =
            rcgen::generate_simple_self_signed(vec!["ui.com".to_string()]).unwrap();
        let key = PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key_pair.serialize_der()));
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::ring::default_provider(),
        ))
        .with_protocol_versions(&[&rustls::version::TLS12])
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(vec![cert.der().clone()], key)
        .unwrap();
        let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (tx, rx) = oneshot::channel();
        tokio::spawn(async move {
            let mut tx = Some(tx);
            while let Ok((tcp, _)) = listener.accept().await {
                let Ok(mut tls) = acceptor.accept(tcp).await else {
                    continue;
                };
                let mut received = Vec::new();
                let _ = tls.read_to_end(&mut received).await;
                let _ = tls.shutdown().await;
                if let Some(tx) = tx.take() {
                    let _ = tx.send(received);
                }
            }
        });
        (address, rx)
    }

    #[tokio::test]
    async fn the_request_reaches_the_switch_over_tls() {
        let (address, received) = start_switch().await;

        let output = adopt(address, "0C:EA:14:00:20:F7", URL).await.unwrap();

        assert_eq!(
            received.await.unwrap(),
            adopt_request("0c:ea:14:00:20:f7", address.ip(), URL)
        );
        assert!(output.stdout.contains(URL), "{}", output.stdout);
        assert_eq!(output.exit_code, None);
        assert!(output.via_tls);
        assert!(output.host_key.unwrap().starts_with("SHA256:"));
    }

    #[tokio::test]
    async fn a_port_without_tls_is_an_error_naming_the_device() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move {
            if let Ok((mut stream, _)) = listener.accept().await {
                let _ = stream.write_all(b"SSH-2.0-dropbear\r\n").await;
            }
        });

        let err = adopt(address, "0c:ea:14:00:20:f7", URL).await.unwrap_err();

        assert_eq!(err.kind(), "Command");
        assert!(err.to_string().contains("127.0.0.1"), "{err}");
    }

    #[tokio::test]
    async fn an_invalid_mac_is_rejected_before_connecting() {
        let address: SocketAddr = "127.0.0.1:1".parse().unwrap();
        let err = adopt(address, "kaputt", URL).await.unwrap_err();
        assert_eq!(err.kind(), "InvalidInput");
    }
}
