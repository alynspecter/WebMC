import { describe, expect, it } from "vitest";
import { firewallProblems } from "../src/lanCheck";

const node = "C:\Program Files\nodejs\node.exe";

describe("LAN firewall check", () => {
  it("is fine when an allow rule covers the network's profile", () => {
    expect(firewallProblems({ categories: ["Public"], enabled: { Public: true }, rules: [{ action: "Allow", profile: "Public" }] }, node)).toEqual([]);
    expect(firewallProblems({ categories: ["Private"], enabled: { Private: true }, rules: [{ action: "Allow", profile: "Private, Public" }] }, node)).toEqual([]);
    expect(firewallProblems({ categories: ["DomainAuthenticated"], enabled: { Domain: true }, rules: [{ action: "Allow", profile: "Any" }] }, node)).toEqual([]);
  });

  it("reports a missing rule for the profile in use, with the command to add one", () => {
    const p = firewallProblems({ categories: ["Private"], enabled: { Private: true }, rules: [{ action: "Allow", profile: "Public" }] }, node);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/no rule .* Private networks/);
    expect(p[0]).toContain(`-Profile Private -Program "${node}"`);
  });

  it("reports a block rule even when an allow rule exists (block wins)", () => {
    const p = firewallProblems({ categories: ["Public"], enabled: { Public: true }, rules: [{ action: "Allow", profile: "Public" }, { action: "Block", profile: "Public" }] }, node);
    expect(p[0]).toMatch(/BLOCKS Node.js on Public/);
  });

  it("is fine when the firewall is off for that profile", () => {
    expect(firewallProblems({ categories: ["Public"], enabled: { Public: false }, rules: [] }, node)).toEqual([]);
  });
});
