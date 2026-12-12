// S9 regression: the root .gitignore was saved as UTF-16, which git does not
// parse, so .env and node_modules were NOT ignored.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const rootIgnore = path.resolve(__dirname, "../../.gitignore");

describe("S9: root .gitignore", () => {
  it("is plain UTF-8/ASCII text (no BOM, no NUL bytes)", () => {
    const buf = fs.readFileSync(rootIgnore);
    expect(buf.includes(0)).toBe(false);
    expect(buf[0]).not.toBe(0xff);
    expect(buf[0]).not.toBe(0xfe);
  });

  it("actually makes git ignore env files and node_modules, but not .env.example", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gi-"));
    fs.copyFileSync(rootIgnore, path.join(dir, ".gitignore"));
    execFileSync("git", ["init", "-q"], { cwd: dir });
    const ignored = (p) => {
      try {
        execFileSync("git", ["check-ignore", "-q", "--no-index", p], { cwd: dir });
        return true;
      } catch {
        return false;
      }
    };
    expect(ignored("server/.env")).toBe(true);
    expect(ignored(".env.production")).toBe(true);
    expect(ignored("server/node_modules/x/index.js")).toBe(true);
    expect(ignored("stack/.next/cache")).toBe(true);
    expect(ignored("server/.env.example")).toBe(false);
  });
});