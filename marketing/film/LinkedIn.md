# Español

¿Cuántas apps abrís para consultar los archivos de un solo viaje?

Un PDF con el itinerario, una foto del lago, las notas para la caminata. En el video te muestro cómo pasar de uno a otro incluso sin señal con Fider, el explorador de archivos y lector que desarrollé para Android y Windows.

Uno de los desafíos fue lograr que encontrar un archivo entre miles fuera tan sencillo como abrirlo. Implementé un índice persistente, integré MediaStore en Android y separé los filtros por formato. Ahora, si buscás una presentación, podés ir directo a Docs → PowerPoint.

Fider reúne 30 visores, reconoce 139 extensiones y funciona sin telemetría. Lo desarrollé con Go y Kotlin, con una interfaz compartida en español e inglés.

Estoy probándolo en el día a día y me interesa saber qué formatos usás vos. ¿Qué archivo te cuesta abrir desde el celular?

https://github.com/UzielJP/Click2Read

#Android #Go #Kotlin #OpenSource

---

# English

How many apps do you open to look through the files for a single trip?

A PDF itinerary, a photo of the lake, a trail checklist. In this demo, I use Fider to move between all three without a connection.

Fider is an offline file explorer and reader for Android and Windows. One of the hardest parts was making a file as easy to find among thousands as it is to open. I built a persistent index, integrated Android’s MediaStore and added format filters. Looking for a slide deck? Go straight to Docs → PowerPoint.

It has 30 viewers, recognizes 139 file extensions and runs without telemetry. I built it with Go and Kotlin, with a shared interface in English and Spanish.

I’m testing Fider in my daily routine. What’s the hardest file to open on your phone?

https://github.com/UzielJP/Click2Read

#Android #Go #Kotlin #OpenSource
