import type { NextConfig } from "next";

/**
 * Fog Mode's web app is fully client-rendered against API Gateway, so it is
 * exported as static files and hosted on AWS Amplify Hosting without a
 * server runtime. Journey pages use ?id= query strings so any journey,
 * including ones created in the browser, deep-links and refreshes correctly.
 */
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  transpilePackages: ["@fog-mode/shared"],
  reactStrictMode: true,
};

export default nextConfig;
