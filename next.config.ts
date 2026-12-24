import type { NextConfig } from "next";

const desktopBuild = process.env.SAKSO_DESKTOP === "1";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(desktopBuild ? { output: "standalone" as const, images: { unoptimized: true } } : {}),
  outputFileTracingIncludes: desktopBuild
    ? undefined
    : {
        "/api/*": ["./.runtime/**/*"],
        "/api/**/*": ["./.runtime/**/*"],
      },
  outputFileTracingExcludes: desktopBuild
    ? {
        "*": ["./desktop/**/*", "./.runtime/**/*", "./node_modules/electron/**/*", "./node_modules/electron-builder/**/*"],
      }
    : undefined,
};

export default nextConfig;
