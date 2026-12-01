import * as http from "node:http";
import * as net from "node:net";
import { type DnsLookupFn, resolveSafeAutomationTarget } from "./script-safety.util";

export interface SsrfSafeProxyHandle {
  serverUrl: string;
  close: () => Promise<void>;
}

/**
 * Starts an ephemeral loopback HTTP/CONNECT proxy that validates every browser
 * destination (navigation, redirects, XHR/fetch, subresources, WebSockets) via
 * resolveSafeAutomationTarget and connects directly to the validated IP address
 * to prevent DNS rebinding TOCTOU and redirect-to-internal SSRF.
 */
export async function startSsrfSafeProxy(options: {
  allowPrivate?: boolean;
  lookup?: DnsLookupFn;
} = {}): Promise<SsrfSafeProxyHandle> {
  const sockets = new Set<net.Socket>();

  const server = http.createServer(async (req, res) => {
    const rawUrl = req.url || "";
    try {
      const target = await resolveSafeAutomationTarget(rawUrl, {
        allowPrivate: options.allowPrivate,
        lookup: options.lookup
      });
      const port = target.url.port ? Number(target.url.port) : target.url.protocol === "https:" ? 443 : 80;
      const upstream = http.request(
        {
          host: target.address,
          family: target.family,
          port,
          method: req.method,
          path: `${target.url.pathname}${target.url.search}`,
          headers: {
            ...req.headers,
            host: target.url.host
          }
        },
        (upRes) => {
          res.writeHead(upRes.statusCode || 502, upRes.headers);
          upRes.pipe(res);
        }
      );
      upstream.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end("Bad Gateway");
      });
      req.pipe(upstream);
    } catch {
      if (!res.headersSent) res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Blocked by TestPilot SSRF egress policy");
    }
  });

  server.on("connect", async (req, clientSocket: net.Socket, head) => {
    sockets.add(clientSocket);
    clientSocket.on("close", () => sockets.delete(clientSocket));

    const authority = String(req.url || "");
    const lastColon = authority.lastIndexOf(":");
    const rawHost = lastColon > 0 ? authority.slice(0, lastColon) : authority;
    const port = lastColon > 0 ? Number(authority.slice(lastColon + 1)) || 443 : 443;

    try {
      const target = await resolveSafeAutomationTarget(`https://${rawHost}:${port}`, {
        allowPrivate: options.allowPrivate,
        lookup: options.lookup
      });
      const upstream = net.connect(
        {
          host: target.address,
          family: target.family,
          port
        },
        () => {
          clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          if (head?.length) upstream.write(head);
          upstream.pipe(clientSocket);
          clientSocket.pipe(upstream);
        }
      );
      sockets.add(upstream);
      upstream.on("close", () => sockets.delete(upstream));
      upstream.on("error", () => clientSocket.destroy());
      clientSocket.on("error", () => upstream.destroy());
    } catch {
      clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
    }
  });

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address() as net.AddressInfo;
  const serverUrl = `http://127.0.0.1:${addr.port}`;

  return {
    serverUrl,
    close: async () => {
      for (const s of sockets) {
        s.destroy();
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}
