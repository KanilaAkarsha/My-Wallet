import { Download } from 'lucide-react';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Button, Modal } from '@/components/ui/primitives';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

const InstallContext = createContext<{ installPrompt: InstallPromptEvent | null; isIOS: boolean; isStandalone: boolean; clearInstallPrompt: () => void }>({
  installPrompt: null,
  isIOS: false,
  isStandalone: false,
  clearInstallPrompt: () => undefined,
});

export function PWAInstallProvider({ children }: { children: ReactNode }) {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [isIOS, setIsIOS] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches
      || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsStandalone(standalone);
    setIsIOS(ios && !standalone);
    if (standalone) return;

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  return <InstallContext.Provider value={{ installPrompt, isIOS, isStandalone, clearInstallPrompt: () => setInstallPrompt(null) }}>{children}</InstallContext.Provider>;
}

export function PWAInstallButton({ className, alwaysVisible = false }: { className?: string; alwaysVisible?: boolean }) {
  const { installPrompt, isIOS, isStandalone, clearInstallPrompt } = useContext(InstallContext);
  const [showInstallHelp, setShowInstallHelp] = useState(false);

  const installApp = async () => {
    if (!installPrompt) {
      setShowInstallHelp(true);
      return;
    }
    try {
      await installPrompt.prompt();
      await installPrompt.userChoice;
      clearInstallPrompt();
    } catch (error) {
      console.error('Unable to install MyWallet', error);
      setShowInstallHelp(isIOS);
      clearInstallPrompt();
    }
  };
  const showInstallButton = !isStandalone && (!!installPrompt || isIOS || alwaysVisible);

  return (
    <>
      {showInstallButton && (
        <Button variant="outline" size="sm" className={className} onClick={() => void installApp()} aria-label="Download app">
          <Download className="h-4 w-4" /><span>Download app</span>
        </Button>
      )}
      <Modal open={showInstallHelp} onOpenChange={setShowInstallHelp} title="Download MyWallet">
        <p className="text-sm text-muted-foreground">
          {isIOS
            ? <>To add MyWallet to your Home Screen, tap the Share button in your browser, then choose <span className="font-medium text-foreground">Add to Home Screen</span>.</>
            : <>Open your browser menu and choose <span className="font-medium text-foreground">Install app</span> or <span className="font-medium text-foreground">Add to Home Screen</span>. The option depends on your browser.</>}
        </p>
      </Modal>
    </>
  );
}
