import { Download } from 'lucide-react';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Button, Modal } from '@/components/ui/primitives';

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

const InstallContext = createContext<{ installPrompt: InstallPromptEvent | null; isIOS: boolean; clearInstallPrompt: () => void }>({
  installPrompt: null,
  isIOS: false,
  clearInstallPrompt: () => undefined,
});

export function PWAInstallProvider({ children }: { children: ReactNode }) {
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)').matches
      || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIOS(ios && !standalone);
    if (standalone) return;

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  return <InstallContext.Provider value={{ installPrompt, isIOS, clearInstallPrompt: () => setInstallPrompt(null) }}>{children}</InstallContext.Provider>;
}

export function PWAInstallButton({ className, compact = false }: { className?: string; compact?: boolean }) {
  const { installPrompt, isIOS, clearInstallPrompt } = useContext(InstallContext);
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
  const showInstallButton = !!installPrompt || isIOS;

  return (
    <>
      {showInstallButton && (
        <Button variant="outline" size="sm" className={className} onClick={() => void installApp()} aria-label="Install app">
          <Download className="h-4 w-4" /><span className={compact ? 'hidden sm:inline' : undefined}>Install app</span>
        </Button>
      )}
      <Modal open={showInstallHelp} onOpenChange={setShowInstallHelp} title="Install MyWallet">
        <p className="text-sm text-muted-foreground">To add MyWallet to your Home Screen, tap the Share button in your browser, then choose <span className="font-medium text-foreground">Add to Home Screen</span>.</p>
      </Modal>
    </>
  );
}
