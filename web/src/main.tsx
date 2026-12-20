import '@fontsource-variable/anybody/standard.css'
import '@fontsource-variable/instrument-sans/standard.css'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
