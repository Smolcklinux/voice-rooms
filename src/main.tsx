import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './molduras-animadas.css'
import './eu-mensagens.css'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary.tsx'
import AppUpdateWatcher from './components/AppUpdateWatcher.tsx'
import ToastViewport from './components/ToastViewport.tsx'
import { installBackStack } from './lib/backStack.ts'
import { installErrorMonitoring } from './lib/errorMonitoring/monitor.ts'

// Pilha única do voltar (backStack.ts): liga já na abertura para
// recarregar em cima da sentinela/entrada morta não deixar voltar morto.
installBackStack()

// Diagnóstico de erros zero-mensagem: desligado sem
// VITE_ERROR_MONITORING=on; opt-out do aparelho sempre vence.
installErrorMonitoring()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Último recurso contra tela branca (chunk 404 de deploy,
        erro de render): recarregar furando o cache. Toast e vigia
        de versão ficam fora, vivos mesmo se o App quebrar. */}
    <ErrorBoundary label="o Fallou" fullScreen>
      <App />
    </ErrorBoundary>
    {/* Toast profissional: viewport global único, fora do App. */}
    <ToastViewport />
    <AppUpdateWatcher />
  </StrictMode>,
)

// Service worker (push + atualização): registrado para todo mundo,
// não só para quem ligou notificações. Ele não guarda cache de
// página — só entrega push e se atualiza sozinho (skipWaiting no
// sw.js), para nenhuma versão velha ficar presa no aparelho.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        const check = () => void reg.update().catch(() => undefined);
        window.setInterval(check, 5 * 60 * 1000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') check();
        });
      })
      .catch(() => undefined);
  });
}
