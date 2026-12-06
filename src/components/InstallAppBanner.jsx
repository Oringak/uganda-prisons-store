import React, { useEffect, useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';

export default function InstallAppBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('ups_app_banner_closed') === '1');
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    const ua = window.navigator.userAgent || '';
    const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIOS(ios);

    const standalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator.standalone === true ||
      Boolean(window.Capacitor?.isNativePlatform?.());
    setIsStandalone(standalone);

    function onBeforeInstall(e) {
      e.preventDefault();
      setDeferredPrompt(e);
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  if (isStandalone || dismissed) return null;

  async function handleInstallClick() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice.catch(() => {});
      setDeferredPrompt(null);
      return;
    }
    if (isIOS) {
      setShowIosGuide((v) => !v);
      return;
    }
    window.location.href = '/downloads/UPS-Market-Official-App.apk';
  }

  return (
    <div className="ups-install-banner">
      <div className="jm-container ups-install-inner">
        <div className="ups-install-left">
          <img src="/icons/icon-192.png" alt="UPS Market App" className="ups-install-icon" />
          <div>
            <strong>Get the Official UPS Market Mobile App</strong>
            <span>Works on iPhone (iOS), Android &amp; Desktop — 100% live online</span>
          </div>
        </div>
        <div className="ups-install-actions">
          {isIOS ? (
            <button type="button" className="btn btn-gold btn-sm" onClick={() => setShowIosGuide((v) => !v)}>
              <Share size={14} /> Add to iPhone
            </button>
          ) : (
            <>
              {deferredPrompt && (
                <button type="button" className="btn btn-gold btn-sm" onClick={handleInstallClick}>
                  <Smartphone size={14} /> Install App
                </button>
              )}
              <a
                href="/downloads/UPS-Market-Official-App.apk"
                download="UPS-Market-Official-App.apk"
                className="btn btn-primary btn-sm"
              >
                <Download size={14} /> Android APK
              </a>
            </>
          )}
          <button
            type="button"
            className="ups-install-close"
            aria-label="Dismiss install banner"
            onClick={() => {
              sessionStorage.setItem('ups_app_banner_closed', '1');
              setDismissed(true);
            }}
          >
            <X size={15} />
          </button>
        </div>
      </div>
      {showIosGuide && (
        <div className="jm-container" style={{ paddingTop: 8, paddingBottom: 4, fontSize: '0.82rem', color: '#fdf2f6' }}>
          <strong>Install on iPhone / iPad (iOS):</strong> Tap the <strong>Share</strong> icon (square with upward arrow) in Safari, then tap <strong>&ldquo;Add to Home Screen&rdquo;</strong> &rarr; <strong>Add</strong>.
        </div>
      )}
    </div>
  );
}
