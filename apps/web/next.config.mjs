/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Saida standalone: a imagem de producao fica pequena e nao precisa do
  // node_modules inteiro, o que importa quando o deploy e por pendrive.
  output: 'standalone',
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
  // Em desenvolvimento, encaminha as chamadas para a API. Em producao quem
  // faz isso e o nginx, entao front e API ficam na mesma origem e o cookie
  // de sessao funciona sem CORS.
  async rewrites() {
    if (process.env.NODE_ENV === 'production') return [];
    const target = process.env.API_URL ?? 'http://localhost:4000';
    return [{ source: '/api/:path*', destination: `${target}/api/:path*` }];
  },
};

export default nextConfig;
