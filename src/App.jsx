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

// Makes text clearer: finds the paper brightness in each area and evens it out.
// Large dark areas stay dark.
function enhance(context, w, h, mode) {
  const imageData = context.getImageData(0, 0, w, h)
  const p = imageData.data
  const size = Math.max(8, Math.round(Math.max(w, h) / 48))
  const cols = Math.ceil(w / size)
  const rows = Math.ceil(h / size)
  const brightest = new Float32Array(cols * rows)
  const light = (i) => 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const b = Math.floor(y / size) * cols + Math.floor(x / size)
      brightest[b] = Math.max(brightest[b], light((y * w + x) * 4))
    }
  }

  // Anything much darker than normal paper is treated as a dark area, not a shadow
  const sorted = Array.from(brightest).sort((a, b) => a - b)
  const floor = Math.max(1, sorted[Math.floor(sorted.length * 0.9)] * 0.55)

  // Smooth the paper brightness so there are no visible squares
  const paper = brightest.map((_, b) => {
    const bx = b % cols
    const by = Math.floor(b / cols)
    let total = 0
    let count = 0
    for (let y = Math.max(0, by - 1); y <= Math.min(rows - 1, by + 1); y++) {
      for (let x = Math.max(0, bx - 1); x <= Math.min(cols - 1, bx + 1); x++) {
        total += brightest[y * cols + x]
        count++
      }
    }
    return Math.max(floor, total / count)
  })

  for (let y = 0; y < h; y++) {
    const gy = Math.min(rows - 1, Math.max(0, y / size - 0.5))
    const y0 = Math.floor(gy)
    const y1 = Math.min(rows - 1, y0 + 1)
    for (let x = 0; x < w; x++) {
      const gx = Math.min(cols - 1, Math.max(0, x / size - 0.5))
      const x0 = Math.floor(gx)
      const x1 = Math.min(cols - 1, x0 + 1)
      const top = paper[y0 * cols + x0] * (1 - gx + x0) + paper[y0 * cols + x1] * (gx - x0)
      const bottom = paper[y1 * cols + x0] * (1 - gx + x0) + paper[y1 * cols + x1] * (gx - x0)
      const background = top * (1 - gy + y0) + bottom * (gy - y0)

      const i = (y * w + x) * 4
      if (mode === 'bw') {
        const value = (light(i) / background - 0.45) * (255 / 0.45)
        p[i] = p[i + 1] = p[i + 2] = value
      } else {
        const gain = 235 / background // keeps the paper's colour
        for (let c = 0; c < 3; c++) p[i + c] = (p[i + c] * gain - 128) * 1.25 + 128
      }
    }
  }
  context.putImageData(imageData, 0, 0)
}

const MODES = [
  ['original', 'Original'],
  ['color', 'Colour'],
  ['bw', 'B&W'],
]

// Draws an image with its rotation, crop and enhancement
async function renderImage(image, mode, maxSide) {
  const img = await loadImage(image.url)
  const sideways = image.rotation % 180 !== 0
  const fullW = sideways ? img.height : img.width
  const fullH = sideways ? img.width : img.height
  const crop = image.crop || { x: 0, y: 0, w: 1, h: 1 }
  const scale = Math.min(1, maxSide / Math.max(fullW * crop.w, fullH * crop.h))

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(fullW * crop.w * scale))
  canvas.height = Math.max(1, Math.round(fullH * crop.h * scale))
  const context = canvas.getContext('2d')
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.translate((fullW / 2 - crop.x * fullW) * scale, (fullH / 2 - crop.y * fullH) * scale)
  context.rotate((image.rotation * Math.PI) / 180)
  context.drawImage(
    img,
    (-img.width * scale) / 2,
    (-img.height * scale) / 2,
    img.width * scale,
    img.height * scale
  )

  if (mode !== 'original') enhance(context, canvas.width, canvas.height, mode)
  return canvas
}

// Full-size view with editing tools
function Viewer({ image, onRotate, onCrop, onMode, onClose }) {
  const [src, setSrc] = useState(null)

  useEffect(() => {
    let cancelled = false
    renderImage(image, image.mode, 2000).then((c) => {
      if (!cancelled) setSrc(c.toDataURL('image/jpeg', 0.92))
    })
    return () => {
      cancelled = true
    }
  }, [image])

  return (
    <div className="modal viewer">
      <button className="close" onClick={onClose}>Done</button>
      <div className="modal-scroll">{src ? <img src={src} alt={image.name} /> : 'Loading…'}</div>
      <div className="toolbar">
        <div className="pills">
          {MODES.map(([value, label]) => (
            <button
              key={value}
              className={image.mode === value ? 'active' : ''}
              onClick={() => onMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="tools">
          <button onClick={onRotate}>⟳ Rotate</button>
          <button onClick={onCrop}>✂ Crop</button>
        </div>
      </div>
    </div>
  )
}

// Drag over the picture to choose the part to keep
function Cropper({ image, onApply, onClose }) {
  const [src, setSrc] = useState(null)
  const [start, setStart] = useState(null)
  const [box, setBox] = useState(image.crop)

  useEffect(() => {
    renderImage({ ...image, crop: null }, 'original', 1200).then((c) =>
      setSrc(c.toDataURL('image/jpeg', 0.9))
    )
  }, [image])

  function point(e) {
    const r = e.currentTarget.getBoundingClientRect()
    const limit = (n) => Math.min(1, Math.max(0, n))
    return { x: limit((e.clientX - r.left) / r.width), y: limit((e.clientY - r.top) / r.height) }
  }

  function move(e) {
    if (!start) return
    const end = point(e)
    setBox({
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      w: Math.abs(end.x - start.x),
      h: Math.abs(end.y - start.y),
    })
  }

  const percent = (n) => `${n * 100}%`

  return (
    <div className="modal">
      <p>Drag over the picture to select the part to keep.</p>
      {src && (
        <div
          className="crop-area"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            setStart(point(e))
            setBox(null)
          }}
          onPointerMove={move}
          onPointerUp={() => setStart(null)}
        >
          <img src={src} alt={image.name} draggable="false" />
          {box && (
            <div
              className="crop-box"
              style={{
                left: percent(box.x),
                top: percent(box.y),
                width: percent(box.w),
                height: percent(box.h),
              }}
            />
          )}
        </div>
      )}
      <div className="modal-buttons">
        <button onClick={() => onApply(box && box.w > 0.02 && box.h > 0.02 ? box : null)}>
          Apply
        </button>
        <button onClick={() => onApply(null)}>Remove crop</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}

function Preview({ image, onClick }) {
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

  return <img src={src} alt={image.name} draggable="false" onClick={onClick} />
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

const QUALITY = {
  small: { side: 1200, jpeg: 0.6 },
  medium: { side: 1800, jpeg: 0.8 },
  high: { side: 2500, jpeg: 0.92 },
}

function App() {
  const [images, setImages] = useState([])
  const [fileName, setFileName] = useState('')
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)
  const [dragIndex, setDragIndex] = useState(null)
  const [quality, setQuality] = useState('high')
  const [viewingId, setViewingId] = useState(null)
  const [cropping, setCropping] = useState(null)
  const [readyFile, setReadyFile] = useState(null) // PDF waiting to be shared

  useEffect(() => setReadyFile(null), [images, quality, fileName])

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
        {
        if (i !== index) return image
        const c = image.crop
        return {
          ...image,
          rotation: (image.rotation + 90) % 360,
          crop: c && { x: 1 - c.y - c.h, y: c.x, w: c.h, h: c.w },
        }
      }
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

  function clearAll() {
    if (!window.confirm('Remove all images?')) return
    images.forEach((image) => URL.revokeObjectURL(image.url))
    setImages([])
    setMessage(null)
  }

  function applyCrop(crop) {
    setImages(images.map((image) => (image.id === cropping.id ? { ...image, crop } : image)))
    setCropping(null)
  }

  async function sendFile(file) {
    try {
      await navigator.share({ files: [file] })
      setMessage({ type: 'success', text: 'Shared!' })
      setReadyFile(null)
    } catch (error) {
      if (error.name === 'AbortError') return // user closed the share menu
      setReadyFile(file) // browser wants one more tap
      setMessage({ type: 'info', text: 'PDF is ready. Tap "Send now".' })
    }
  }

  const viewIndex = images.findIndex((image) => image.id === viewingId)

  async function createPdf(share) {
    setBusy(true)
    try {
      let pdf

      for (let i = 0; i < images.length; i++) {
        setMessage({ type: 'info', text: `Creating PDF… page ${i + 1} of ${images.length}` })
        await new Promise((resolve) => setTimeout(resolve, 50)) // show the message

        const canvas = await renderImage(images[i], images[i].mode, QUALITY[quality].side)
        const scale = 842 / Math.max(canvas.width, canvas.height)
        const width = canvas.width * scale
        const height = canvas.height * scale
        const orientation = width > height ? 'landscape' : 'portrait'

                const margin = 24 // white border in points; increase for a bigger gap
        const page = [width + margin * 2, height + margin * 2]

        if (i === 0) {
          pdf = new jsPDF({ orientation, unit: 'pt', format: page })
        } else {
          pdf.addPage(page, orientation)
        }
        pdf.addImage(canvas.toDataURL('image/jpeg', QUALITY[quality].jpeg), 'JPEG', margin, margin, width, height)
      }

      const name = makeFileName(fileName)
      if (share) {
        const file = new File([pdf.output('blob')], name, { type: 'application/pdf' })
        if (navigator.canShare({ files: [file] })) await sendFile(file)
        else setMessage({ type: 'error', text: 'Sharing is not supported here. Use Download.' })
      } else {
        pdf.save(name)
        setMessage({ type: 'success', text: `Done! Saved as ${name}` })
      }
    } catch (error) {
      console.error(error)
      setMessage({ type: 'error', text: `Could not create the PDF: ${error.message || error.type || error}` })
    }
    setBusy(false)
  }

  return (
    <div className="container" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
      <h1>Image to PDF Converter</h1>
      <p className="subtitle">Turn your photos into one PDF. Your files stay on your device.</p>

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
            <Preview image={image} onClick={() => setViewingId(image.id)} />
            <button onClick={() => moveImage(index, index - 1)} disabled={busy || index === 0}>
              ←
            </button>
            <button
              onClick={() => moveImage(index, index + 1)}
              disabled={busy || index === images.length - 1}
            >
              →
            </button>
            <button onClick={() => removeImage(index)} disabled={busy}>
              ✕
            </button>
          </div>
        ))}
      </div>

      {images.length > 0 && (
        <div className="settings">
          <div className="setting">
            <span>Enhance all pages</span>
            <div className="pills">
              {MODES.map(([value, label]) => (
                <button
                  key={value}
                  className={images.every((i) => i.mode === value) ? 'active' : ''}
                  onClick={() => setAllModes(value)}
                  disabled={busy}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="setting">
            <span>Quality</span>
            <div className="pills">
              {Object.keys(QUALITY).map((key) => (
                <button
                  key={key}
                  className={quality === key ? 'active' : ''}
                  onClick={() => setQuality(key)}
                  disabled={busy}
                >
                  {key[0].toUpperCase() + key.slice(1)}
                </button>
              ))}
            </div>
          </div>

          <label className="setting">
            <span>File name</span>
            <div className="filename">
              <input
                type="text"
                placeholder="Optional"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
              />
              <em>.pdf</em>
            </div>
          </label>
        </div>
      )}

      <div className="actions">
        <button
          className="download"
          onClick={() => createPdf(false)}
          disabled={busy || images.length === 0}
        >
          {busy ? 'Creating PDF…' : 'Download PDF'}
        </button>
        {navigator.canShare && (
          <button
            onClick={() => (readyFile ? sendFile(readyFile) : createPdf(true))}
            disabled={busy || images.length === 0}
          >
            {readyFile ? 'Send now' : 'Share PDF'}
          </button>
        )}
        <button className="clear" onClick={clearAll} disabled={busy || images.length === 0}>
          Clear all
        </button>
      </div>

      {viewIndex >= 0 && (
        <Viewer
          image={images[viewIndex]}
          onRotate={() => rotateImage(viewIndex)}
          onCrop={() => setCropping(images[viewIndex])}
          onMode={(mode) => setMode(viewIndex, mode)}
          onClose={() => setViewingId(null)}
        />
      )}
      {cropping && (
        <Cropper image={cropping} onApply={applyCrop} onClose={() => setCropping(null)} />
      )}
    </div>
  )
}

export default App