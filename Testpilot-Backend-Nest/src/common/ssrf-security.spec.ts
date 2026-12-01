import { BadRequestException } from "@nestjs/common";
import * as http from "node:http";
import {
  assertSafeTargetUrl,
  resolveSafeAutomationTarget,
  type DnsLookupFn
} from "./script-safety.util";
import { startSsrfSafeProxy } from "./ssrf-proxy.util";

describe("Workstream B — SSRF Defense-in-Depth", () => {
  const prevPrivate = process.env.ALLOW_PRIVATE_AUTOMATION_TARGETS;

  afterEach(() => {
    if (prevPrivate === undefined) delete process.env.ALLOW_PRIVATE_AUTOMATION_TARGETS;
    else process.env.ALLOW_PRIVATE_AUTOMATION_TARGETS = prevPrivate;
  });

  it("blocks 127.0.0.1, 169.254.169.254, ::1, and IPv4-mapped IPv6 by default", async () => {
    delete process.env.ALLOW_PRIVATE_AUTOMATION_TARGETS;
    const blocked = [
      "http://127.0.0.1:7000/health",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]:8080/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:169.254.169.254]/latest/meta-data/"
    ];
    for (const url of blocked) {
      expect(() => assertSafeTargetUrl(url)).toThrow(BadRequestException);
      await expect(resolveSafeAutomationTarget(url, { allowPrivate: false })).rejects.toThrow(BadRequestException);
    }
  });

  it("blocks nip.io / sslip.io or any hostname resolving to private/metadata IPs", async () => {
    const privateLookup: DnsLookupFn = async (host) => {
      if (host.includes("127.0.0.1.nip.io")) return [{ address: "127.0.0.1", family: 4 }];
      if (host.includes("169.254.169.254.sslip.io")) return [{ address: "169.254.169.254", family: 4 }];
      return [{ address: "93.184.216.34", family: 4 }];
    };

    await expect(
      resolveSafeAutomationTarget("https://127.0.0.1.nip.io/admin", { allowPrivate: false, lookup: privateLookup })
    ).rejects.toThrow(BadRequestException);

    await expect(
      resolveSafeAutomationTarget("https://169.254.169.254.sslip.io/latest", { allowPrivate: true, lookup: privateLookup })
    ).rejects.toThrow(BadRequestException);
  });

  it("allows private non-metadata targets when ALLOW_PRIVATE_AUTOMATION_TARGETS=true, but still blocks metadata", async () => {
    process.env.ALLOW_PRIVATE_AUTOMATION_TARGETS = "true";
    const lookup: DnsLookupFn = async (host) => {
      if (host === "staging.internal") return [{ address: "10.0.1.20", family: 4 }];
      if (host === "meta.internal") return [{ address: "169.254.169.254", family: 4 }];
      return [{ address: "93.184.216.34", family: 4 }];
    };

    const allowed = await resolveSafeAutomationTarget("http://staging.internal:3000/app", {
      allowPrivate: true,
      lookup
    });
    expect(allowed.address).toBe("10.0.1.20");

    expect(() => assertSafeTargetUrl("http://169.254.169.254/latest/meta-data/")).toThrow(BadRequestException);
    await expect(
      resolveSafeAutomationTarget("http://meta.internal/latest/meta-data/", { allowPrivate: true, lookup })
    ).rejects.toThrow(BadRequestException);
  });

  it("blocks DNS rebinding, redirect-to-private, and subresource-to-private inside real SSRF proxy", async () => {
    let lookupCount = 0;
    const rebindingLookup: DnsLookupFn = async (host) => {
      if (host === "rebind.example") {
        lookupCount += 1;
        // First check returns public IP; second check (at proxy connect time) rebinds to 127.0.0.1
        return lookupCount === 1
          ? [{ address: "93.184.216.34", family: 4 }]
          : [{ address: "127.0.0.1", family: 4 }];
      }
      return [{ address: "93.184.216.34", family: 4 }];
    };

    // Initial pre-flight passes with public IP
    const preflight = await resolveSafeAutomationTarget("http://rebind.example/", {
      allowPrivate: false,
      lookup: rebindingLookup
    });
    expect(preflight.address).toBe("93.184.216.34");

    const proxy = await startSsrfSafeProxy({ allowPrivate: false, lookup: rebindingLookup });
    try {
      const proxyUrl = new URL(proxy.serverUrl);

      // 1) DNS rebinding attempt via proxy must return 403
      const rebindStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request(
          {
            host: proxyUrl.hostname,
            port: Number(proxyUrl.port),
            method: "GET",
            path: "http://rebind.example/secret"
          },
          (res) => resolve(res.statusCode || 0)
        );
        req.on("error", reject);
        req.end();
      });
      expect(rebindStatus).toBe(403);

      // 2) Direct private/metadata subresource or redirect destination via proxy must return 403
      const metaStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request(
          {
            host: proxyUrl.hostname,
            port: Number(proxyUrl.port),
            method: "GET",
            path: "http://169.254.169.254/latest/meta-data/"
          },
          (res) => resolve(res.statusCode || 0)
        );
        req.on("error", reject);
        req.end();
      });
      expect(metaStatus).toBe(403);

      // 3) CONNECT tunnel to 127.0.0.1 must return 403
      const connectStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request({
          host: proxyUrl.hostname,
          port: Number(proxyUrl.port),
          method: "CONNECT",
          path: "127.0.0.1:7000"
        });
        req.on("connect", (res, socket) => {
          socket.destroy();
          resolve(res.statusCode || 0);
        });
        req.on("error", reject);
        req.end();
      });
      expect(connectStatus).toBe(403);
    } finally {
      await proxy.close();
    }
  });
});
