import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";
export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  // This header is overwritten from the request URL by our Worker, never trusted from the visitor.
  const origin = requestHeaders.get("x-mega-request-origin");
  const title = "Mega Engenharia e Locações";
  const description = "Construindo sonhos. Entregando qualidade. Conheça nossos modelos de casas e consulte lotes com privacidade.";
  const image = origin ? new URL("/og.png", origin).href : undefined;
  return { title, description, robots: { index: false, follow: false },
    icons: { icon: "/images/logo.png", shortcut: "/images/logo.png" },
    openGraph: { title, description, locale: "pt_BR", type: "website", images: image ? [{ url: image, width: 1731, height: 909, alt: title }] : [] },
    twitter: { card: "summary_large_image", title, description, images: image ? [image] : [] },
  };
}
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="pt-BR"><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@600;700;800&family=Work+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap" /></head><body>{children}<noscript><div className="noscript-notice">Ative o JavaScript para consultar lotes e gerenciar reservas. Você também pode falar com a empresa pelos contatos desta página.</div></noscript></body></html>;
}
