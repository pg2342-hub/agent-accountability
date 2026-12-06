// Written by Replit's Agent when it found that Baton read Clerk's verifyToken result the wrong way.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { verifyToken, getUser } = vi.hoisted(() => ({
  verifyToken: vi.fn(),
  getUser: vi.fn(),
}));

vi.mock("@clerk/backend", () => ({
  verifyToken,
  createClerkClient: () => ({ users: { getUser } }),
}));

describe("Clerk session identity", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    // Only mocked SDK calls use this placeholder; no real credentials or network calls.
    vi.stubEnv("CLERK_SECRET_KEY", "test-only-placeholder");
    vi.stubEnv("BATON_ORIGINS", "");
    getUser.mockResolvedValue({ fullName: "Test Person" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("accepts the public SDK's direct payload for a personal account", async () => {
    verifyToken.mockResolvedValue({ sub: "user_test", v: 2 });
    const { whoFromToken } = await import("./auth");
    await expect(whoFromToken("test-session")).resolves.toEqual({
      userId: "user_test",
      name: "Test Person",
      team: "user_test",
      maxRole: "approver",
    });
  });

  it.each([
    [{ sub: "user_test", v: 2, o: { id: "org_team", rol: "admin" } }, "approver"],
    [{ sub: "user_test", v: 2, o: { id: "org_team", rol: "member" } }, "steerer"],
    [{ sub: "user_test", org_id: "org_team", org_role: "org:admin" }, "approver"],
    [{ sub: "user_test", org_id: "org_team", org_role: "org:member" }, "steerer"],
    [{ sub: "user_test", v: 2, o: { id: "org_team" } }, "steerer"],
  ])("uses the verified organization and caps its role", async (claims, maxRole) => {
    verifyToken.mockResolvedValue(claims);
    const { whoFromToken } = await import("./auth");
    await expect(whoFromToken("test-session")).resolves.toMatchObject({
      userId: "user_test",
      team: "org_team",
      maxRole,
    });
  });

  it("rejects missing tokens without calling Clerk", async () => {
    const { whoFromToken } = await import("./auth");
    await expect(whoFromToken(null)).resolves.toBeNull();
    expect(verifyToken).not.toHaveBeenCalled();
  });

  it("rejects expired or invalid tokens", async () => {
    verifyToken.mockRejectedValue(new Error("Invalid session"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { whoFromToken } = await import("./auth");
    await expect(whoFromToken("invalid-session")).resolves.toBeNull();
    expect(getUser).not.toHaveBeenCalled();
  });

  it("rejects a payload with no user", async () => {
    verifyToken.mockResolvedValue({ v: 2 });
    const { whoFromToken } = await import("./auth");
    await expect(whoFromToken("test-session")).resolves.toBeNull();
    expect(getUser).not.toHaveBeenCalled();
  });

  it("passes configured authorized origins to token verification", async () => {
    vi.stubEnv("BATON_ORIGINS", "https://baton.example/, https://preview.example");
    verifyToken.mockResolvedValue({ sub: "user_test", v: 2 });
    const { whoFromToken } = await import("./auth");
    await whoFromToken("test-session");
    expect(verifyToken).toHaveBeenCalledWith(
      "test-session",
      expect.objectContaining({
        authorizedParties: ["https://baton.example", "https://preview.example"],
      }),
    );
  });
});
