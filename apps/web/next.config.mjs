// Static export so the site can be served from any static host (GitHub Pages staging today).
// NEXT_BASE_PATH lets staging serve it under a sub-path, for example "/promoable/site".
const basePath = process.env.NEXT_BASE_PATH || '';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  basePath,
  images: { unoptimized: true },
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
};

export default nextConfig;
