import { execFile } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { resolve } from "node:path";
import { lanAddresses } from "./bridge";

/**
 * Startup checks for sharing the bridge on the local network: that this PC has a network address,
 * that the Windows firewall lets other PCs reach Node.js (the bridge and the client page both run in
 * node.exe) on the kind of network this PC is on, and that the folders the bridge writes to are
 * writable. Each problem comes with what to do about it. Nothing here changes any setting.
 */

export interface FirewallRule {
  action: "Allow" | "Block";
  /** "Any", or a comma list of Domain / Private / Public. */
  profile: string;
}
export interface FirewallState {
  /** Categories of the connected networks: Public, Private, DomainAuthenticated. */
  categories: string[];
  /** Firewall on/off per profile name (Domain, Private, Public). */
  enabled: Record<string, boolean>;
  /** Enabled inbound rules for this node.exe. */
  rules: FirewallRule[];
}

const profileOf = (category: string) => (category === "DomainAuthenticated" ? "Domain" : category);
const covers = (rule: FirewallRule, profile: string) => rule.profile === "Any" || rule.profile.split(/,\s*/).includes(profile);

/** Problems with the firewall state for other PCs reaching node.exe (empty: fine). */
export function firewallProblems(s: FirewallState, nodePath: string): string[] {
  const out: string[] = [];
  for (const category of s.categories) {
    const profile = profileOf(category);
    if (s.enabled[profile] === false) continue; // firewall off for this kind of network
    const fix = `run this once in PowerShell as administrator:\n    New-NetFirewallRule -DisplayName "WebMC (Node.js)" -Direction Inbound -Action Allow -Profile ${profile} -Program "${nodePath}"`;
    if (s.rules.some((r) => r.action === "Block" && covers(r, profile))) {
      out.push(`The Windows firewall BLOCKS Node.js on ${profile} networks, so other PCs cannot connect. Remove the "Block" rule for Node.js in "Windows Defender Firewall > Advanced settings > Inbound Rules", then ${fix}`);
    } else if (!s.rules.some((r) => r.action === "Allow" && covers(r, profile))) {
      out.push(`The Windows firewall has no rule letting other PCs reach Node.js on ${profile} networks (this PC's network is ${profile}). To allow it, ${fix}`);
    }
  }
  return out;
}

const PS_SCRIPT = (nodePath: string) => `
$ErrorActionPreference = 'SilentlyContinue'
$node = '${nodePath.replace(/'/g, "''")}'
$cats = @(Get-NetConnectionProfile | ForEach-Object { [string]$_.NetworkCategory })
$en = @{}; Get-NetFirewallProfile | ForEach-Object { $en[[string]$_.Name] = [bool]($_.Enabled -eq 'True' -or $_.Enabled -eq 1) }
$rules = @(Get-NetFirewallApplicationFilter | Where-Object { $_.Program -and ([Environment]::ExpandEnvironmentVariables($_.Program)) -ieq $node } | Get-NetFirewallRule |
  Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' } | ForEach-Object { @{ action = [string]$_.Action; profile = [string]$_.Profile } })
@{ categories = $cats; enabled = $en; rules = $rules } | ConvertTo-Json -Depth 4 -Compress
`;

/** Reads the firewall state for this node.exe (Windows only; null elsewhere or when it cannot be read). */
export function readFirewall(nodePath = process.execPath): Promise<FirewallState | null> {
  if (process.platform !== "win32") return Promise.resolve(null);
  return new Promise((done) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS_SCRIPT(nodePath)], { timeout: 20000, windowsHide: true }, (err, stdout) => {
      if (err) return done(null);
      try {
        const j = JSON.parse(stdout.trim()) as { categories?: string[] | string; enabled?: Record<string, boolean>; rules?: FirewallRule[] | FirewallRule };
        const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]);
        done({ categories: arr(j.categories), enabled: j.enabled ?? {}, rules: arr(j.rules) });
      } catch {
        done(null);
      }
    });
  });
}

/** Folders the bridge writes to (the imported assets) that it cannot write. */
export function folderProblems(root: string): string[] {
  const out: string[] = [];
  for (const dir of [root, resolve(root, "assets")]) {
    if (!existsSync(dir)) continue;
    try {
      accessSync(dir, constants.W_OK);
    } catch {
      out.push(`The bridge cannot write to ${dir}: imported textures and models cannot be saved. Move WebMC to a folder you own (e.g. your Desktop or Documents) or give your account write access.`);
    }
  }
  return out;
}

/** Runs every check for LAN mode and returns the problems found (empty: other PCs can connect). */
export async function lanProblems(root: string): Promise<string[]> {
  const out = folderProblems(root);
  if (!lanAddresses().length) out.push("This PC has no local network address: connect it to Wi-Fi or a network cable, then restart the bridge.");
  const fw = await readFirewall();
  if (fw) out.push(...firewallProblems(fw, process.execPath));
  return out;
}
