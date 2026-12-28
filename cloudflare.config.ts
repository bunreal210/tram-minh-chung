import { defineConfig, bindings } from "cf/config";

export default defineConfig({
  accountId: "db5c45d70903b06573161b84032b497b",
  worker: {
    name: "tram-minh-chung",
    entrypoint: "./worker/index.ts",
    domains: ["minhchungthi.pcv.io.vn", "tramminhchung.pcv.io.vn"],
    compatibilityDate: "2026-12-27",
    compatibilityFlags: ["nodejs_compat"],
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    env: {
      DB: bindings.d1({
        name: "tram-minh-chung-db",
        id: "40c2b978-1468-425b-8c9d-fe6d4dc90bc2",
      }),
      R2: bindings.r2({
        name: "tram-minh-chung-uploads",
      }),
      TURNSTILE_SITEKEY: bindings.text("0x4AAAAAAHER-9l2idYj5-gI"),
      TURNSTILE_HOSTNAMES: bindings.text("minhchungthi.pcv.io.vn,tramminhchung.pcv.io.vn,tram-minh-chung.pcv-vinhbun.workers.dev"),
    },
  },
});
