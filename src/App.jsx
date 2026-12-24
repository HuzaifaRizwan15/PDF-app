import { useEffect, useState } from 'react'
import { jsPDF } from 'jspdf'

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = url
  })
}

// Makes text clearer: compares each pixel with the area around it,
// which whitens the paper (even with shadows) and darkens the text
function enhance(context, w, h, mode) {
  const imageData = context.getImageData(0, 0, w, h)
  const p = imageData.data
  const gray = new Float32Array(w * h)
  const sums = new Float64Array((w + 1) * (h + 1)) // running totals

  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      gray[i] = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2]
      row += gray[i]
      sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1] + row
    }
  }

  const radius = Math.max(8, Math.round(Math.max(w, h) / 32))

  for (let y = 0; y < h; y++) {
    const top = Math.max(0, y - radius)
    const bottom = Math.min(h, y + radius + 1)
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - radius)
      const right = Math.min(w, x + radius + 1)
      const total =
        sums[bottom * (w + 1) + right] - sums[top * (w + 1) + right] -
        sums[bottom * (w + 1) + left] + sums[top * (w + 1) + left]
      const average = total / ((bottom - top) * (right - left))

      const i = y * w + x
      const ratio = gray[i] / Math.max(average, 1)
      const value = Math.min(255, Math.max(0, ((ratio - 0.6) / 0.35) * 255))

      if (mode === 'bw') {
        p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = value
      } else {
        const boost = value / Math.max(gray[i], 1)
        p[i * 4] *= boost
        p[i * 4 + 1] *= boost
        p[i * 4 + 2] *= boost
      }
    }
  }
  context.putImageData(imageData, 0, 0)
}

// Draws an image with its rotation and enhancement (used for previews and PDF)
async function renderImage(image, mode, maxSide) {
  const img = await loadImage(image.url)
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
  const w = Math.round(img.width * scale)
  const h = Math.round(img.height * scale)
  const sideways = image.rotation % 180 !== 0

  const canvas = document.createElement('canvas')
  canvas.width = sideways ? h : w
  canvas.height = sideways ? w : h
  const context = canvas.getContext('2d')
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.translate(canvas.width / 2, canvas.height / 2)
  context.rotate((image.rotation * Math.PI) / 180)
  context.drawImage(img, -w / 2, -h / 2, w, h)

  if (mode !== 'original') enhance(context, canvas.width, canvas.height, mode)
  return canvas
}

function Preview({ image }) {
  const [src, setSrc] = useState(image.url)

  useEffect(() => {
    let cancelled = false
    renderImage(image, image.mode, 600).then((canvas) => {
      if (!cancelled) setSrc(canvas.toDataURL('image/jpeg', 0.85))
    })
    return () => {
      cancelled = true
    }
  }, [image])

  return <img src={src} alt={image.name} draggable="false" />
}

// Typed name is used as it is; date and time are added only to the default name
function makeFileName(typed) {
  const clean = typed.trim().replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|]/g, '').trim()
  if (clean) return `${clean}.pdf`

  const now = new Date()
  const two = (n) => String(n).padStart(2, '0')
  const stamp =
    `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}` +
    `_${two(now.getHours())}-${two(now.getMinutes())}-${two(now.getSeconds())}`
  return `scan_${stamp}.pdf`
}

function App() {
  const [images, setImages] = useState([])
  const [fileName, setFileName] = useState('')
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)
  const [dragIndex, setDragIndex] = useState(null)

  async function addFiles(fileList) {
    const good = []
    const bad = []
    setMessage({ type: 'info', text: 'Adding images…' })

    for (const file of Array.from(fileList)) {
      const url = URL.createObjectURL(file)
      try {
        if (!['image/jpeg', 'image/png'].includes(file.type)) throw new Error()
        await loadImage(url) // fails if the file is damaged or fake
        good.push({ id: url, name: file.name, url, rotation: 0, mode: 'original' })
      } catch {
        URL.revokeObjectURL(url)
        bad.push(file.name)
      }
    }

    setImages((current) => [...current, ...good])
    setMessage(
      bad.length
        ? { type: 'error', text: `Couldn't add: ${bad.join(', ')}. Use JPG or PNG images.` }
        : { type: 'success', text: `Added ${good.length} image(s).` }
    )
  }

  function handleChange(event) {
    addFiles(event.target.files)
    event.target.value = '' // lets you pick the same file again
  }

  function handleDrop(event) {
    event.preventDefault()
    if (!busy && event.dataTransfer.files.length) addFiles(event.dataTransfer.files)
  }

  function removeImage(index) {
    setImages(images.filter((image, i) => i !== index))
  }

  function rotateImage(index) {
    setImages(
      images.map((image, i) =>
        i === index ? { ...image, rotation: (image.rotation + 90) % 360 } : image
      )
    )
  }

  function setMode(index, mode) {
    setImages(images.map((image, i) => (i === index ? { ...image, mode } : image)))
  }

  function setAllModes(mode) {
    setImages(images.map((image) => ({ ...image, mode })))
  }

  function moveImage(from, to) {
    const newImages = [...images]
    const [moved] = newImages.splice(from, 1)
    newImages.splice(to, 0, moved)
    setImages(newImages)
  }

  async function createPdf() {
    setBusy(true)
    try {
      let pdf

      for (let i = 0; i < images.length; i++) {
        setMessage({ type: 'info', text: `Creating PDF… page ${i + 1} of ${images.length}` })
        await new Promise((resolve) => setTimeout(resolve, 50)) // show the message

        const canvas = await renderImage(images[i], images[i].mode, 2500)
        const scale = 842 / Math.max(canvas.width, canvas.height)
        const width = canvas.width * scale
        const height = canvas.height * scale
        const orientation = width > height ? 'landscape' : 'portrait'

        if (i === 0) {
          pdf = new jsPDF({ orientation, unit: 'pt', format: [width, height] })
        } else {
          pdf.addPage([width, height], orientation)
        }
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, width, height)
      }

      const name = makeFileName(fileName)
      pdf.save(name)
      setMessage({ type: 'success', text: `Done! Saved as ${name}` })
    } catch (error) {
      console.error(error)
      setMessage({ type: 'error', text: 'Could not create the PDF. Try fewer or smaller images.' })
    }
    setBusy(false)
  }

  return (
    <div className="container" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
      <h1>Image to PDF Converter</h1>
      <p className="subtitle">Turn your photos into one PDF.</p>

      <label className="upload">
        📁 Click to add images, or drag and drop them here
        <input
          type="file"
          accept="image/jpeg, image/png"
          multiple
          disabled={busy}
          onChange={handleChange}
        />
      </label>

      {message && <p className={`message ${message.type}`}>{message.text}</p>}

      <div className="gallery">
        {images.map((image, index) => (
          <div
            className="card"
            key={image.id}
            draggable={!busy}
            onDragStart={(e) => {
              e.dataTransfer.setData('text/plain', String(index))
              setDragIndex(index)
            }}
            onDragEnd={() => setDragIndex(null)}
            onDrop={() => dragIndex !== null && moveImage(dragIndex, index)}
          >
            <Preview image={image} />
            <select
              value={image.mode}
              onChange={(e) => setMode(index, e.target.value)}
              disabled={busy}
            >
              <option value="original">Original</option>
              <option value="color">Enhance (colour)</option>
              <option value="bw">Enhance (B&W)</option>
            </select>
            <button onClick={() => moveImage(index, index - 1)} disabled={busy || index === 0}>
              ←
            </button>
            <button
              onClick={() => moveImage(index, index + 1)}
              disabled={busy || index === images.length - 1}
            >
              →
            </button>
            <button onClick={() => rotateImage(index)} disabled={busy}>
              ⟳
            </button>
            <button onClick={() => removeImage(index)} disabled={busy}>
              ✕
            </button>
          </div>
        ))}
      </div>

      <div className="controls">
        <select
          value=""
          onChange={(e) => setAllModes(e.target.value)}
          disabled={busy || images.length === 0}
        >
          <option value="" disabled>Apply to all images…</option>
          <option value="original">Original</option>
          <option value="color">Enhance (colour)</option>
          <option value="bw">Enhance (black and white)</option>
        </select>
        <input
          type="text"
          placeholder="File name (optional)"
          value={fileName}
          onChange={(e) => setFileName(e.target.value)}
        />
      </div>

      <button className="download" onClick={createPdf} disabled={busy || images.length === 0}>
        {busy ? 'Creating PDF…' : 'Download PDF'}
      </button>
    </div>
  )
}

export default App