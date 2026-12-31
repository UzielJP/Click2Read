# Fider · Presentación

Montaje de 30 segundos a 30 fps. Las capturas de la app usan una carpeta de demostración y datos ficticios. La interfaz móvil se capturó en Chrome con dimensiones de Android y el motor local de Fider. Los marcos de los dispositivos y las transiciones se dibujan con Canvas. La banda instrumental original se generó con Sound y se recortó para este montaje.

## Renderizar

Usá Node.js 24, la fuente Segoe UI y FFmpeg con libx264. El ejecutable debe estar en el PATH o indicado en la variable FFMPEG. Desde esta carpeta ejecutá los siguientes comandos.

```sh
npm install
npm run feed
npm run wide
```

Las exportaciones MP4 y sus portadas JPG quedan en `dist/film/` en la raíz del repositorio. Feed produce 1080 × 1350 y wide produce 1920 × 1080. Ambos incluyen español e inglés. Los archivos exportados quedan fuera de Git.

Para ver una hoja de fotogramas antes de exportar, ejecutá `node render.cjs es feed preview`. Los tiempos y textos están en `render.cjs`. Antes de publicar, comprobá el nombre de autor y el enlace del cierre si cambió la dirección del repositorio.

[Textos para LinkedIn](LinkedIn.md)
