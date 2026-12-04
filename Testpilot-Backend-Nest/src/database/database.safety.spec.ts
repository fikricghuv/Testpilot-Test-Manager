import { assertSafeDatabaseTarget, isLocalDatabaseUrl } from "./database.module";

describe("Database safety guard", () => {
  const prevAllow = process.env.ALLOW_REMOTE_TEST_DB;

  afterEach(() => {
    if (prevAllow === undefined) delete process.env.ALLOW_REMOTE_TEST_DB;
    else process.env.ALLOW_REMOTE_TEST_DB = prevAllow;
  });

  it("recognizes local hosts as local", () => {
    expect(isLocalDatabaseUrl("postgresql://postgres:pw@localhost:5432/app")).toBe(true);
    expect(isLocalDatabaseUrl("postgresql://postgres:pw@127.0.0.1:5432/app")).toBe(true);
    expect(isLocalDatabaseUrl("postgresql://postgres:pw@host.docker.internal:5433/app")).toBe(true);
    expect(isLocalDatabaseUrl("postgresql://postgres:pw@postgres:5432/app")).toBe(true);
  });

  it("flags hosted database hosts as non-local", () => {
    expect(isLocalDatabaseUrl("postgresql://user:pw@ep-cool-pooler.us-east-2.aws.neon.tech/neondb")).toBe(false);
    expect(isLocalDatabaseUrl("postgresql://user:pw@db.example.supabase.co:5432/postgres")).toBe(false);
  });

  it("refuses test runs against non-local database hosts unless ALLOW_REMOTE_TEST_DB=true", () => {
    delete process.env.ALLOW_REMOTE_TEST_DB;
    expect(() =>
      assertSafeDatabaseTarget("postgresql://user:pw@ep-cool-pooler.aws.neon.tech/neondb", "test")
    ).toThrow(/Refusing to run tests against non-local database host/);

    process.env.ALLOW_REMOTE_TEST_DB = "true";
    expect(() =>
      assertSafeDatabaseTarget("postgresql://user:pw@ep-cool-pooler.aws.neon.tech/neondb", "test")
    ).not.toThrow();
  });

  it("allows local database hosts in test mode", () => {
    delete process.env.ALLOW_REMOTE_TEST_DB;
    expect(() =>
      assertSafeDatabaseTarget("postgresql://postgres:pw@localhost:5432/testpilot", "test")
    ).not.toThrow();
  });
});
