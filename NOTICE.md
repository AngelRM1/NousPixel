NOTICE — NousPixel
====================

Este proyecto usa software de terceros con sus propias licencias.
El código propio de NousPixel no incluye copias de esos proyectos salvo
lo indicado; los modelos y runtimes se descargan en tiempo de ejecución
desde sus fuentes oficiales.

1. Modelo de quitar fondo: ISNet general-use int8 (ORMBG)
   - Fuente: https://huggingface.co/onnx-community/ormbg-ONNX
     (archivo onnx/model_quantized.onnx, ~44 MB)
   - Modelo: IS-Net / DIS, de Qin, Dai, Hu, Fan, Shao y Van Gool,
     "Highly Accurate Dichotomous Image Segmentation", ECCV 2022.
   - Licencia: Apache License 2.0
     (https://github.com/xuebinqin/DIS/blob/main/LICENSE.md).
     Se permite el uso comercial con atribución; no se ha modificado
     el modelo. La exportación a ONNX es de imgly GmbH (MIT).
   - NO se usa RMBG de BRIA (CC BY-NC, solo no comercial) ni la
     librería @imgly/background-removal (AGPL-3.0).

2. ONNX Runtime Web (onnxruntime-web)
   - Licencia: MIT License (https://github.com/microsoft/onnxruntime).
   - Se carga bajo demanda (entry point solo-WASM) y su runtime WASM
     lo emite Next.js en el propio sitio; se ejecuta 100% en el
     navegador del usuario.

3. Quitar elementos: OpenCV.js 4.10.0
   - Fuente: https://docs.opencv.org/4.10.0/opencv.js (build de un
     solo archivo, ~10 MB, servido desde /opencv/ en este sitio).
   - Licencia: Apache License 2.0 (https://opencv.org/license/).
     Se permite el uso comercial con atribución; no se ha modificado.
   - Se usa solo cv.inpaint (INPAINT_TELEA) para rellenar la zona
     pintada con los píxeles vecinos.

4. Quitar elementos (motor IA): LaMa big-lama int4/int8
   - Fuente: https://huggingface.co/othytenk/lama-int4-int8
     (archivo lama_int4_int8_r4.onnx, ~37 MB; copia cuantizada del
     LaMa-ONNX de Carve). El modelo solo se descarga al elegirlo y
     solo para imágenes de 512×512 o menos.
   - Modelo: LaMa, de Suvorov et al., "Resolution-robust Large Mask
     Inpainting with Fourier Convolutions", WACV 2022.
   - Licencia: Apache License 2.0. Se permite el uso comercial con
     atribución; no se ha modificado el modelo.

5. Metadatos: exifr
   - Librería para leer EXIF (fecha, cámara, GPS) sin subir la imagen.
   - Licencia: MIT License (https://github.com/MikeKovarik/exifr).
   - Se carga de forma dinámica solo al abrir el visor de metadatos.

6. Super-resolución (experimental): Real-ESRGAN x4plus fp16
   - Fuente: https://huggingface.co/othytenk/realesrgan-x4plus
     (archivo realesrgan_x4plus_fp16.onnx, ~34 MB). El modelo solo se
     descarga al usar la super-resolución.
   - Modelo: Real-ESRGAN, de Wang et al., "Real-ESRGAN: Training Real-World
     Blind Super-Resolution with Pure Synthetic Data", ICCVW 2021.
   - Licencia: BSD 3-Clause. Se permite el uso comercial con atribución;
     no se ha modificado el modelo.

7. Otras dependencias (ver package.json)
   - Next.js, React, Tailwind CSS, JSZip, jsPDF: licencias MIT (o
     Apache-2.0 en el caso de partes de Next.js). Todas permiten el uso
     comercial. jsPDF se carga de forma dinámica solo al pulsar
     «Descargar PDF».

Atribución en la página: el pie de NousPixel indica el modelo ISNet
(Apache-2.0) y ONNX Runtime Web (MIT) usados para quitar el fondo, y
OpenCV.js (Apache-2.0) y LaMa (Apache-2.0) usados para quitar elementos.
