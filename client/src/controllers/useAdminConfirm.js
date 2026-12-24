import { createContext, useContext } from 'react'

export const AdminConfirmContext = createContext(null)

export function useAdminConfirm() {
  const ctx = useContext(AdminConfirmContext)
  if (!ctx) {
    throw new Error('useAdminConfirm must be used within AdminConfirmProvider')
  }
  return ctx
}
