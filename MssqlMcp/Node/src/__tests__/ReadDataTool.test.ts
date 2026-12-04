import { describe, it, expect, vi } from "vitest";
import { ReadDataTool } from "../tools/ReadDataTool.js";
import type { ConnectionManager } from "../ConnectionManager.js";

function makeTool() {
  const query = vi.fn().mockResolvedValue({ recordset: [{ a: 1 }] });
  const manager = {
    resolveConnection: vi.fn().mockResolvedValue({ request: () => ({ query }) }),
  } as unknown as ConnectionManager;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  return { tool: new ReadDataTool(manager), query };
}

describe("ReadDataTool validation", () => {
  it.each([
    "SELECT * FROM movies WHERE genre = 'comedy'",
    "SELECT id, name FROM dbo.users WHERE id = 1;",
    "SELECT COUNT(*) AS n FROM orders",
  ])("runs a plain SELECT: %s", async (sql) => {
    const { tool, query } = makeTool();
    const result = await tool.run({ query: sql });
    expect(result.success).toBe(true);
    expect(query).toHaveBeenCalledWith(sql);
  });

  // Bypass strings (SM-4090): a comment marker inside a string literal made the
  // comment-stripping regex hide a write statement that SQL Server still runs.
  it.each([
    ["block comment opened inside a string, DELETE on its own line",
      "SELECT '/*' AS a\nDELETE FROM users\nSELECT '*/' AS b"],
    ["block comment opened inside a string, DELETE after a semicolon",
      "SELECT '/*' AS a;\nDELETE FROM users;\nSELECT '*/' AS b"],
    ["block comment hiding a semicolon and a DROP",
      "SELECT '/*' AS a\n;/**/DROP TABLE users\n--*/'"],
    ["block comment hiding UPDATE without semicolon",
      "SELECT 1 AS [/*]\nUPDATE users SET admin = 1\nSELECT 2 AS [*/]"],
    ["line comment marker inside a string",
      "SELECT '--' AS a\nDELETE FROM users"],
    ["TRUNCATE inside a string that holds a block comment",
      "SELECT 'x/*' AS a TRUNCATE TABLE users SELECT '*/' AS b"],
    ["EXEC hidden behind a string-opened block comment",
      "SELECT '/*' AS a\nEXEC('DROP TABLE users')\nSELECT '*/' AS b"],
    ["INSERT hidden behind a string-opened block comment",
      "SELECT '/*' AS a\nINSERT INTO users(name) VALUES ('x')\nSELECT '*/' AS b"],
    ["semicolon hidden in a block comment",
      "SELECT 1 /* ; */ ; SELECT 2"],
    ["second statement after a string holding a semicolon",
      "SELECT ';' AS a; SELECT name FROM sys.sql_logins"],
    ["write statement inside a plain block comment",
      "SELECT 1 /* DELETE FROM users */"],
  ])("rejects %s", async (_label, sql) => {
    const { tool, query } = makeTool();
    const result = await tool.run({ query: sql });
    expect(result.success).toBe(false);
    expect(result.error).toBe("SECURITY_VALIDATION_FAILED");
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects a query that does not start with SELECT", async () => {
    const { tool, query } = makeTool();
    const result = await tool.run({ query: "/* x */ DELETE FROM users" });
    expect(result.success).toBe(false);
    expect(query).not.toHaveBeenCalled();
  });
});
