import { useEffect, useState } from 'react';

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-16 left-4 z-50 flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-600 px-3 py-1.5 text-xs font-medium text-white shadow-md"
    >
      <span className="h-2 w-2 rounded-full bg-white motion-safe:animate-pulse shrink-0" />
      Sem conexão — exibindo dados em cache.
    </div>
  );
}
