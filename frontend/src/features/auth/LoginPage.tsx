import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { useAuth, useToast } from '../../context'
import { toUserFriendlyError } from '../../lib/errors'
import workmeshLogo from '../../assets/workmesh-logo.png'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const DEMO_ACCOUNTS = [
  { role: 'Manager', roleKey: 'MANAGER' as const, code: 'MGR-001', email: 'manager.eng@workmesh.test' },
  { role: 'Employee', roleKey: 'EMPLOYEE' as const, code: 'EMP-001', email: 'employee.dev@workmesh.test' },
]

const DEMO_DEVICE_ID_KEY = 'workmesh_demo_device_id'

function getOrCreateDemoDeviceId(): string {
  try {
    const existing = window.localStorage.getItem(DEMO_DEVICE_ID_KEY)
    if (existing && existing.length >= 8) return existing
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `demo-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
    window.localStorage.setItem(DEMO_DEVICE_ID_KEY, created)
    return created
  } catch {
    return `demo-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
  }
}

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { login, loginDemo } = useAuth()
  const { showToast } = useToast()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({})
  const [isLoading, setIsLoading] = useState(false)

  const validate = (): boolean => {
    const nextErrors: { email?: string; password?: string } = {}

    if (!email.trim()) {
      nextErrors.email = 'Email is required'
    } else if (!EMAIL_REGEX.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address'
    }

    if (!password) {
      nextErrors.password = 'Password is required'
    }

    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()

    if (!validate()) {
      return
    }

    setIsLoading(true)
    setErrors({})

    try {
      await login(email.trim(), password)
      showToast('Signed in successfully', 'success')
      const from = (location.state as { from?: { pathname: string } })?.from?.pathname ?? '/'
      navigate(from, { replace: true })
    } catch (err) {
      const message = toUserFriendlyError(err, 'Invalid credentials. Please try again.')
      setErrors({ form: message })
      showToast(message, 'error')
    } finally {
      setIsLoading(false)
    }
  }

  const handleQuickDemo = async (roleKey: 'EMPLOYEE' | 'MANAGER', roleLabel: string) => {
    setIsLoading(true)
    setErrors({})
    try {
      await loginDemo?.(roleKey, getOrCreateDemoDeviceId())
      showToast(`Signed into isolated ${roleLabel} demo session`, 'success')
      const from = (location.state as { from?: { pathname: string } })?.from?.pathname ?? '/'
      navigate(from, { replace: true })
    } catch (err) {
      const message = toUserFriendlyError(err, 'Unable to start demo session.')
      setErrors({ form: message })
      showToast(message, 'error')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center bg-slate-50 px-4 sm:px-6 lg:px-8 py-12">
      <div className="max-w-md w-full space-y-8 bg-white p-8 sm:p-10 rounded-2xl shadow-sm border border-slate-200">
        <div className="text-center">
          <img
            src={workmeshLogo}
            alt="WorkMesh"
            className="w-11 h-11 mx-auto rounded-xl object-cover shadow-xs mb-3"
          />
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Sign in to your account
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            WorkMesh Technologies Pvt. Ltd. enterprise workspace
          </p>
        </div>

        {errors.form && (
          <div
            role="alert"
            className="rounded-lg bg-red-50 p-4 border border-red-200 text-sm text-red-700 break-words overflow-hidden"
          >
            {errors.form}
          </div>
        )}

        <form className="mt-6 space-y-4" onSubmit={handleSubmit} noValidate>
          <div>
            <label htmlFor="email" className="block text-xs font-semibold text-slate-700 mb-1">
              Email address
            </label>
            <div>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                autoFocus
                disabled={isLoading}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value)
                  if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }))
                }}
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? 'email-error' : undefined}
                className={`block w-full rounded-lg border px-3.5 py-2.5 text-slate-900 shadow-2xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 sm:text-sm transition-colors disabled:opacity-60 ${
                  errors.email ? 'border-red-400 focus:border-red-500' : 'border-slate-300'
                }`}
                placeholder="name@company.com"
              />
              {errors.email && (
                <p id="email-error" className="mt-1 text-xs text-red-600 font-medium">
                  {errors.email}
                </p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="password" className="block text-xs font-semibold text-slate-700 mb-1">
              Password
            </label>
            <div>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  disabled={isLoading}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value)
                    if (errors.password) setErrors((prev) => ({ ...prev, password: undefined }))
                  }}
                  aria-invalid={!!errors.password}
                  aria-describedby={errors.password ? 'password-error' : undefined}
                  className={`block w-full rounded-lg border pl-3.5 pr-10 py-2.5 text-slate-900 shadow-2xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 sm:text-sm transition-colors disabled:opacity-60 ${
                    errors.password ? 'border-red-400 focus:border-red-500' : 'border-slate-300'
                  }`}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-0 px-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {errors.password && (
                <p id="password-error" className="mt-1 text-xs text-red-600 font-medium">
                  {errors.password}
                </p>
              )}
            </div>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isLoading}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 border border-transparent rounded-lg shadow-xs text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-hidden focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isLoading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
              {isLoading ? 'Signing in...' : 'Sign in'}
            </button>
          </div>
        </form>

        {/* Demo Credentials Quick-Select Pill Box */}
        <div className="pt-4 border-t border-slate-100 space-y-4">
          <div>
            <p className="text-xs font-medium text-slate-500 text-center mb-2.5">
              Quick demo sign-in
            </p>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={isLoading}
                  onClick={() => void handleQuickDemo(acc.roleKey, acc.role)}
                  className="p-2 text-center rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50/60 hover:border-indigo-300 transition-colors cursor-pointer disabled:opacity-60"
                  title={`Sign in as isolated ${acc.role} (${acc.code})`}
                >
                  <span className="block text-xs font-bold text-slate-800 leading-tight">
                    {acc.role}
                  </span>
                  <span className="block text-[10px] text-slate-500 truncate mt-0.5">
                    {acc.code}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <p className="text-center text-xs text-slate-500">
            Want your own isolated workspace?{' '}
            <Link to="/signup" className="font-semibold text-indigo-600 hover:text-indigo-500">
              Create a free workspace
            </Link>
          </p>
        </div>
      </div>
    </div>
  )
}
