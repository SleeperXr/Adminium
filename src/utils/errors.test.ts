/**
 * @file errors.test.ts - Unit tests for reading command rejection values
 */

import { describe, it, expect } from "vitest";
import { errorMessage, isAppError } from "./errors";

describe("errorMessage", () => {
  it("passes plain string rejections through", () => {
    expect(errorMessage("Zugriff verweigert")).toBe("Zugriff verweigert");
  });

  it("uses the message of a structured AppError", () => {
    const err = { kind: "AdminRequired", message: "Administratorrechte erforderlich" };
    expect(isAppError(err)).toBe(true);
    expect(errorMessage(err)).toBe("Administratorrechte erforderlich");
  });

  it("handles Error instances and anything else", () => {
    expect(errorMessage(new Error("kaputt"))).toBe("kaputt");
    expect(errorMessage(42)).toBe("42");
    expect(errorMessage(null)).toBe("null");
  });

  it("does not mistake arbitrary objects for AppErrors", () => {
    expect(isAppError({ message: "ohne kind" })).toBe(false);
    expect(isAppError({ kind: 1, message: "x" })).toBe(false);
  });
});
