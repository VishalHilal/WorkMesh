import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth, useToast } from '../../context'
import { toUserFriendlyError } from '../../lib/errors'
import workmeshLogo from '../../assets/workmesh-logo.png'

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface FieldErrors {
  companyName?: string
  firstName?: string
  lastName?: string
  email?: string
  password?: string
  form?: string
}

export function SignupPage() {
  const navigate = useNavigate()
  const { register } = useAuth()
  const { showToast } = useToast()

  const [companyName, setCompanyName] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [isLoading, setIsLoading] = useState(false)

  const validate = (): boolean => {
    const nextErrors: FieldErrors = {}

    if (companyName.trim().length < 2) {
      nextErrors.companyName = 'Company name must be at least 2 characters'
    }
    if (!firstName.trim()) {
      nextErrors.firstName = 'First name is required'
    }
    if (!lastName.trim()) {
      nextErrors.lastName = 'Last name is required'
    }
    if (!email.trim()) {
      nextErrors.email = 'Email is required'
    } else if (!EMAIL_REGEX.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address'
    }
    if (!password) {
      nextErrors.password = 'Password is required'
    } else if (password.length < 8) {
      nextErrors.password = 'Password must be at least 8 characters'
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
      await register({
        companyName: companyName.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        password,
      })
      showToast('Workspace created successfully', 'success')
      navigate('/', { replace: true })
    } catch (err) {
      const message = toUserFriendlyError(err, 'Unable to create workspace. Please try again.')
      setErrors({ form: message })
      showToast(message, 'error')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4 sm:px-6 lg:px-8 py-12">
      <div className="max-w-md w-full space-y-6 bg-white p-8 sm:p-10 rounded-2xl shadow-sm border border-slate-200">
        <div className="text-center">
          <img
            src={workmeshLogo}
            alt="WorkMesh"
            className="w-11 h-11 mx-auto rounded-xl object-cover shadow-xs mb-3"
          />
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            Create your workspace
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            Launch an isolated multi-tenant WorkMesh AI environment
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

        <form className="space-y-4" onSubmit={handleSubmit} noValidate>
          <div>
            <label htmlFor="companyName" className="block text-xs font-semibold text-slate-700 mb-1">
              Company / Workspace name
            </label>
            <input
              id="companyName"
              name="companyName"
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              aria-invalid={!!errors.companyName}
              className={`block w-full rounded-lg border px-3.5 py-2.5 text-slate-900 shadow-2xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 sm:text-sm transition-colors ${
                errors.companyName ? 'border-red-400 focus:border-red-500' : 'border-slate-300'
              }`}
              placeholder="Acme Corp"
            />
            {errors.companyName && (
              <p className="mt-1 text-xs text-red-600 font-medium">{errors.companyName}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="firstName" className="block text-xs font-semibold text-slate-700 mb-1">
                First name
              </label>
              <input
                id="firstName"
                name="firstName"
                type="text"
                autoComplete="given-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                aria-invalid={!!errors.firstName}
                className={`block w-full rounded-lg border px-3.5 py-2.5 text-slate-900 shadow-2xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 sm:text-sm transition-colors ${
                  errors.firstName ? 'border-red-400 focus:border-red-500' : 'border-slate-300'
                }`}
                placeholder="First name"
              />
              {errors.firstName && (
                <p className="mt-1 text-xs text-red-600 font-medium">{errors.firstName}</p>
              )}
            </div>

            <div>
              <label htmlFor="lastName" className="block text-xs font-semibold text-slate-700 mb-1">
                Last name
              </label>
              <input
                id="lastName"
                name="lastName"
                type="text"
                autoComplete="family-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                aria-invalid={!!errors.lastName}
                className={`block w-full rounded-lg border px-3.5 py-2.5 text-slate-900 shadow-2xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 sm:text-sm transition-colors ${
                  errors.lastName ? 'border-red-400 focus:border-red-500' : 'border-slate-300'
                }`}
                placeholder="Last name"
              />
              {errors.lastName && (
                <p className="mt-1 text-xs text-red-600 font-medium">{errors.lastName}</p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="signup-email" className="block text-xs font-semibold text-slate-700 mb-1">
              Work email
            </label>
            <input
              id="signup-email"
              name="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={!!errors.email}
              className={`block w-full rounded-lg border px-3.5 py-2.5 text-slate-900 shadow-2xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 sm:text-sm transition-colors ${
                errors.email ? 'border-red-400 focus:border-red-500' : 'border-slate-300'
              }`}
              placeholder="you@company.com"
            />
            {errors.email && (
              <p className="mt-1 text-xs text-red-600 font-medium">{errors.email}</p>
            )}
          </div>

          <div>
            <label htmlFor="signup-password" className="block text-xs font-semibold text-slate-700 mb-1">
              Password
            </label>
            <input
              id="signup-password"
              name="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={!!errors.password}
              className={`block w-full rounded-lg border px-3.5 py-2.5 text-slate-900 shadow-2xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 sm:text-sm transition-colors ${
                errors.password ? 'border-red-400 focus:border-red-500' : 'border-slate-300'
              }`}
              placeholder="Minimum 8 characters"
            />
            {errors.password && (
              <p className="mt-1 text-xs text-red-600 font-medium">{errors.password}</p>
            )}
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={isLoading}
              className="w-full flex justify-center py-2.5 px-4 border border-transparent rounded-lg shadow-xs text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 focus:outline-hidden focus:ring-2 focus:ring-offset-2 focus:ring-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isLoading ? 'Creating workspace...' : 'Create workspace'}
            </button>
          </div>
        </form>

        <p className="text-center text-xs text-slate-500 pt-2 border-t border-slate-100">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-indigo-600 hover:text-indigo-500">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  )
}
