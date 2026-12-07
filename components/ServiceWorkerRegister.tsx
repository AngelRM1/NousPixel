"use client";

import { useEffect } from "react";

/**
 * Registra el service worker de NousPixel.
 * Limitación: solo se registra en producción y cuando la ruta es «/».
 * En la URL enmascarada /NousPixel de utilidades.nouslogic.xyz el SW no
 * puede registrarse con ese alcance (el SW vive en la raíz del dominio
 * que lo sirve y su scope no cubre la ruta enmascarada), así que ahí
 * simplemente no se instala: la app sigue funcionando sin PWA.
 */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;
    if (window.location.pathname !== "/") return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // Sin PWA si el registro falla: la app funciona igual.
    });
  }, []);

  return null;
}
