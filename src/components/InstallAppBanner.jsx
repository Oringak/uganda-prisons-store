import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';

export default function InstallAppBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('ups_app_banner_closed') === '1');
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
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
    // Fallback: directly download the official signed Android APK
    window.location.href = '/downloads/UPS-Market-Official-App.apk';
  }

  return (
    <div className="ups-install-banner">
      <div className="jm-container ups-install-inner">
        <div className="ups-install-left">
          <img src="/icons/icon-192.png" alt="UPS Market App" className="ups-install-icon" />
          <div>
            <strong>Get the Official UPS Market Mobile App</strong>
            <span>Fast full-screen Android &amp; iOS shopping — 100% live online</span>
          </div>
        </div>
        <div className="ups-install-actions">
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
    </div>
  );
}
