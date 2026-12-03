import QRCode from 'qrcode'
import { useEffect, useState } from 'react'
import { initials } from '../utils'

/** Configuració de Traccar Client / OwnTracks amb codis QR. */

function b64Utf8(s: string): string {
  const bytes = new TextEncoder().encode(s)
  let bin = ''
  bytes.forEach((b) => (bin += String.fromCharCode(b)))
  return btoa(bin)
}

export function trackerLinks(token: string, username: string, fullName: string, origin = window.location.origin) {
  const traccarServer = `${origin}/api/ingest/osmand`
  // Traccar Client (v10+): en escanejar una URL https, l'origen+ruta passa a ser el servidor i els paràmetres, la configuració.
  // Verificat al codi font (traccar-client-sdk LocationFilter/Config):
  //  - si distance > 0, l'interval s'IGNORA (només envia en moure's) → distance=0
  //  - stop_detection pausa el GPS quan està quiet → false (cal veure'l encara que estigui aturat)
  //  - buffer: guarda les posicions sense cobertura i les envia després
  const traccarQr = `${traccarServer}?${new URLSearchParams({
    id: token,
    accuracy: 'high',
    interval: '10',
    distance: '0',
    angle: '0',
    heartbeat: '60',
    stop_detection: 'false',
    buffer: 'true',
    wakelock: 'true',
  })}`
  const owntracksUrl = `${origin}/api/ingest/owntracks?token=${encodeURIComponent(token)}`
  const owntracksConfig = {
    _type: 'configuration',
    mode: 3, // HTTP
    url: owntracksUrl,
    monitoring: 2, // move
    deviceId: username,
    tid: initials(fullName).slice(0, 2) || 'PC',
    locatorInterval: 10,
    locatorDisplacement: 10,
  }
  const owntracksQr = `owntracks:///config?inline=${encodeURIComponent(b64Utf8(JSON.stringify(owntracksConfig)))}`
  return { traccarServer, traccarQr, owntracksUrl, owntracksQr }
}

function Qr({ value, size = 200 }: { value: string; size?: number }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    QRCode.toDataURL(value, { width: size, margin: 2, errorCorrectionLevel: 'M' })
      .then(setSrc)
      .catch(() => setSrc(''))
  }, [value, size])
  return src ? <img className="qr" src={src} width={size} height={size} alt="Codi QR" /> : <div className="qr" style={{ width: size, height: size }} />
}

export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="copy-field">
      <code>{value}</code>
      <button
        type="button"
        className="btn btn-small"
        onClick={() => {
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          })
        }}
      >
        {copied ? 'Copiat' : 'Copiar'}
      </button>
    </span>
  )
}

export function TrackerSetup({ token, username, fullName }: { token: string; username: string; fullName: string }) {
  const [tab, setTab] = useState<'traccar' | 'owntracks'>('traccar')
  const links = trackerLinks(token, username, fullName)

  return (
    <div className="tracker-setup">
      <div className="tabs">
        <button type="button" className={tab === 'traccar' ? 'on' : ''} onClick={() => setTab('traccar')}>Traccar Client (recomanada)</button>
        <button type="button" className={tab === 'owntracks' ? 'on' : ''} onClick={() => setTab('owntracks')}>OwnTracks</button>
      </div>

      {tab === 'traccar' ? (
        <div className="qr-block">
          <Qr value={links.traccarQr} />
          <div className="qr-steps">
            <ol>
              <li>Instal·la <b>Traccar Client</b> (App Store / Google Play).</li>
              <li>A l'app, ves a <b>Configuració</b> i toca la <b>icona del QR</b>.</li>
              <li>Escaneja aquest codi: es configura tot sol (servidor, identificador, enviament cada 10 s encara que estigui aturat, i cua sense cobertura).</li>
              <li>Activa el seguiment. Dona permís d'ubicació <b>«Sempre»</b> i, a Android, treu l'app de l'<b>optimització de bateria</b>.</li>
            </ol>
            <details>
              <summary>Configuració manual</summary>
              <div className="manual">
                <div>URL del servidor: <CopyField value={links.traccarServer} /></div>
                <div>Identificador del dispositiu: <CopyField value={token} /></div>
                <div>Precisió <b>alta</b> · Interval <b>10 s</b> · Distància <b>0</b> · Detecció d'aturada <b>desactivada</b> · Memòria intermèdia (buffer) <b>activada</b></div>
              </div>
            </details>
          </div>
        </div>
      ) : (
        <div className="qr-block">
          <Qr value={links.owntracksQr} />
          <div className="qr-steps">
            <ol>
              <li>Instal·la <b>OwnTracks</b>.</li>
              <li>A l'app, activa <b>«Permetre configuració per URI»</b> (Android: Configuració → Avançat · iOS: Configuració). Les versions noves ho porten desactivat.</li>
              <li>Escaneja el codi amb la <b>càmera del mòbil</b> i obre l'enllaç amb OwnTracks.</li>
            </ol>
            <details>
              <summary>Configuració manual</summary>
              <div className="manual">
                <div>Mode: <b>HTTP</b> · Monitoratge: <b>Move</b></div>
                <div>URL: <CopyField value={links.owntracksUrl} /></div>
              </div>
            </details>
          </div>
        </div>
      )}
      <small className="muted">Aquest identificador és personal. Quan acabi el servei, cal aturar també l'app.</small>
    </div>
  )
}
