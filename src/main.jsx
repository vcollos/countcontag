import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import AdminApp from './admin/AdminApp.jsx'

const searchParams = new URLSearchParams(window.location.search)
const isAdminRoute = window.location.pathname.startsWith('/admin') || searchParams.get('admin') === '1'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isAdminRoute ? <AdminApp /> : <App />}
  </StrictMode>,
)
