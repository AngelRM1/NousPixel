import type { Metadata } from "next";
import "./globals.css";
import ServiceWorkerRegister from "../components/ServiceWorkerRegister";

export const metadata: Metadata = {
  title: "NousPixel — por NousLogic",
  description:
    "NousPixel, editor de imágenes en el navegador: convierte formato, cambia resolución, comprime, renombra por lote y descarga en ZIP. Tus archivos nunca salen de tu dispositivo. La razón ordena el cosmos.",
  manifest: "/manifest.json",
};

export const viewport = {
  themeColor: "#0891b2",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        {/* Antes del primer pintado: marca el html en móvil para que el CSS
            oculte la rama de escritorio y no se vea un instante antes del
            acordeón. Se sincroniza luego con matchMedia en page.tsx. */}
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(window.matchMedia('(max-width: 1023px)').matches){document.documentElement.classList.add('np-mobile')}}catch(e){}",
          }}
        />
      </head>
      <body className="min-h-screen bg-slate-100 text-slate-900 antialiased">
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}
