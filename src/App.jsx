import { useState } from 'react'
import { jsPDF } from 'jspdf'

// Wait for an image to load
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = url
  })
}

function App() {
  const [images, setImages] = useState([])

  function handleChange(event) {
    const files = Array.from(event.target.files)
    const newImages = files.map((file) => ({
      name: file.name,
      url: URL.createObjectURL(file),
    }))
    setImages(newImages)
  }
  function removeImage(index) {
    setImages(images.filter((image, i) => i !== index))
  }

  function moveImage(index, step) {
    const newImages = [...images]
    const target = index + step
    const temp = newImages[index]
    newImages[index] = newImages[target]
    newImages[target] = temp
    setImages(newImages)
  }
    async function createPdf() {
    let pdf

    for (let i = 0; i < images.length; i++) {
      const img = await loadImage(images[i].url)

      // Draw on a canvas with a white background
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const context = canvas.getContext('2d')
      context.fillStyle = 'white'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(img, 0, 0)
      const data = canvas.toDataURL('image/jpeg', 0.92)

            // Give every page the same longest side, keeping the image's shape
      const longSide = 842 // the long side of an A4 page, in points
      const scale = longSide / Math.max(img.width, img.height)
      const width = img.width * scale
      const height = img.height * scale
      const orientation = width > height ? 'landscape' : 'portrait'

      if (i === 0) {
        pdf = new jsPDF({ orientation, unit: 'pt', format: [width, height] })
      } else {
        pdf.addPage([width, height], orientation)
      }

      pdf.addImage(data, 'JPEG', 0, 0, width, height)
    }

    pdf.save('images.pdf')
  }

    return (
    <div className="container">
            <h1>Image to PDF Converter</h1>
      <p className="subtitle">Turn your photos into one PDF.</p>

      <label className="upload">
        📁 Click here to choose JPG or PNG images
        <input
          type="file"
          accept="image/jpeg, image/png"
          multiple
          onChange={handleChange}
        />
      </label>

      <div className="gallery">
        {images.map((image, index) => (
          <div className="card" key={image.url}>
            <img src={image.url} alt={image.name} />
            <button onClick={() => moveImage(index, -1)} disabled={index === 0}>
              ←
            </button>
            <button onClick={() => moveImage(index, 1)} disabled={index === images.length - 1}>
              →
            </button>
            <button onClick={() => removeImage(index)}>Remove</button>
          </div>
        ))}
      </div>

            <button className="download" onClick={createPdf} disabled={images.length === 0}>
        Download PDF
      </button>
    </div>
  )
}

export default App