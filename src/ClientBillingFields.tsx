import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import { useTranslation } from './i18n'
import {
  BILLING_LIMITS,
  COUNTRY_CODES,
  TAX_ID_KINDS,
  type BillingDraft,
  type BillingErrors,
  type BuyerType,
  type MissingInvoiceField,
  type TaxIdKind,
} from './lib/clientBilling'
import { SelectField } from './ui'
import { useCodeOptions, useCurrencyOptions } from './useCodeOptions'

/** The "Automatic invoices need: …" line for a client that lacks data, or nothing when it has all it needs. */
export function MissingInvoiceNote({ missing, id }: { missing: readonly MissingInvoiceField[]; id?: string }) {
  const { t } = useTranslation()
  if (missing.length === 0) return null
  const fields = missing.map((field) => t(`clientBilling.missing.${field}`)).join(', ')
  return (
    <Typography
      id={id}
      component="span"
      variant="caption"
      data-testid="invoice-missing"
      data-missing={missing.join(' ')}
      sx={{ display: 'block', color: 'warning.dark' }}
    >
      {t('clientBilling.missingNote', { fields })}
    </Typography>
  )
}

/**
 * The optional "Billing details" section of the client form (the `invoicing` feature). With `draft` null the client
 * has none, and the section offers to add them.
 */
export function ClientBillingFields({
  draft,
  errors,
  clientName,
  missing,
  onAdd,
  onRemove,
  onChange,
}: {
  draft: BillingDraft | null
  errors: BillingErrors
  /** The client's name, shown as the legal name's placeholder since it is the fallback. */
  clientName: string
  missing: readonly MissingInvoiceField[]
  onAdd: () => void
  onRemove: () => void
  onChange: (changes: Partial<BillingDraft>, ...cleared: (keyof BillingErrors)[]) => void
}) {
  const { t } = useTranslation()
  const countries = useCodeOptions(COUNTRY_CODES, 'region')
  const currencies = useCurrencyOptions()
  const headingId = 'client-billing-heading'

  const text = (
    field: 'legalName' | 'firstName' | 'lastName' | 'street' | 'postcode' | 'city',
    maxLength: number,
    extra: { helperText?: string; placeholder?: string; autoComplete?: string } = {},
  ) => (
    <TextField
      label={t(`clientBilling.${field}`)}
      value={draft?.[field] ?? ''}
      onChange={(event) => onChange({ [field]: event.target.value })}
      helperText={extra.helperText}
      placeholder={extra.placeholder}
      slotProps={{
        htmlInput: { maxLength, autoComplete: extra.autoComplete ?? 'off', 'data-testid': `billing-${field}` },
        inputLabel: extra.placeholder ? { shrink: true } : undefined,
      }}
    />
  )

  return (
    <Box
      component="section"
      aria-labelledby={headingId}
      data-testid="client-billing"
      sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}
    >
      <Stack direction="row" sx={{ alignItems: 'baseline', justifyContent: 'space-between', gap: 1, mb: 0.5 }}>
        <Typography variant="subtitle1" component="h3" id={headingId} sx={{ fontWeight: 650 }}>
          {t('clientBilling.heading')}
        </Typography>
        {draft && (
          <Button size="small" color="inherit" onClick={onRemove}>
            {t('clientBilling.remove')}
          </Button>
        )}
      </Stack>
      <MissingInvoiceNote missing={missing} />
      {!draft ? (
        <Box sx={{ mt: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {t('clientBilling.intro')}
          </Typography>
          <Button variant="outlined" onClick={onAdd} data-testid="billing-add">
            {t('clientBilling.add')}
          </Button>
        </Box>
      ) : (
        <Box sx={{ display: 'grid', gap: 2, mt: 1.5 }}>
          <ToggleButtonGroup
            aria-label={t('clientBilling.buyerType')}
            exclusive
            size="small"
            color="primary"
            value={draft.buyerType}
            onChange={(_, value: BuyerType | null) => value && onChange({ buyerType: value }, 'taxId')}
            sx={{ justifySelf: 'start' }}
          >
            <ToggleButton value="company" data-testid="billing-buyer-company">
              {t('clientBilling.company')}
            </ToggleButton>
            <ToggleButton value="person" data-testid="billing-buyer-person">
              {t('clientBilling.person')}
            </ToggleButton>
          </ToggleButtonGroup>

          {draft.buyerType === 'company' ? (
            <>
              {text('legalName', BILLING_LIMITS.legalName, {
                placeholder: clientName.trim() || undefined,
                helperText: t('clientBilling.legalNameHelp'),
              })}
              <SelectField
                label={t('clientBilling.taxIdKind')}
                value={draft.taxIdKind}
                onChange={(event) => onChange({ taxIdKind: event.target.value as TaxIdKind }, 'taxId')}
              >
                {TAX_ID_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`clientBilling.taxIdKinds.${kind}`)}
                  </option>
                ))}
              </SelectField>
              {draft.taxIdKind !== 'none' && (
                <TextField
                  label={t('clientBilling.taxId')}
                  value={draft.taxId}
                  onChange={(event) => onChange({ taxId: event.target.value }, 'taxId')}
                  error={!!errors.taxId}
                  helperText={errors.taxId ? t(`clientBilling.errors.${errors.taxId}`) : undefined}
                  slotProps={{
                    htmlInput: {
                      maxLength: BILLING_LIMITS.taxId,
                      autoComplete: 'off',
                      'data-testid': 'billing-tax-id',
                    },
                  }}
                />
              )}
            </>
          ) : (
            <>
              <Typography variant="caption" color="text.secondary">
                {t('clientBilling.personPrivacy')}
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ gap: 2, '& > *': { flex: 1 } }}>
                {text('firstName', BILLING_LIMITS.personName)}
                {text('lastName', BILLING_LIMITS.personName)}
              </Stack>
            </>
          )}

          {text('street', BILLING_LIMITS.street)}
          <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ gap: 2 }}>
            <Box sx={{ flex: '0 0 140px' }}>{text('postcode', BILLING_LIMITS.postcode)}</Box>
            <Box sx={{ flex: 1, display: 'grid' }}>{text('city', BILLING_LIMITS.city)}</Box>
          </Stack>
          <SelectField
            label={t('clientBilling.country')}
            value={draft.country}
            onChange={(event) => onChange({ country: event.target.value }, 'country')}
            error={!!errors.country}
            helperText={errors.country ? t(`clientBilling.errors.${errors.country}`) : undefined}
            slotProps={{ htmlInput: { 'data-testid': 'billing-country' } }}
          >
            {countries.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </SelectField>
          <TextField
            label={t('clientBilling.email')}
            type="email"
            value={draft.email}
            onChange={(event) => onChange({ email: event.target.value }, 'email')}
            error={!!errors.email}
            helperText={errors.email ? t(`clientBilling.errors.${errors.email}`) : undefined}
            slotProps={{ htmlInput: { maxLength: BILLING_LIMITS.email, autoComplete: 'off' } }}
          />
          <SelectField
            label={t('clientBilling.currency')}
            value={draft.currency}
            onChange={(event) => onChange({ currency: event.target.value }, 'currency')}
            error={!!errors.currency}
            helperText={
              errors.currency ? t(`clientBilling.errors.${errors.currency}`) : t('clientBilling.currencyHelp')
            }
          >
            <option value="">{t('clientBilling.currencyDefault')}</option>
            {currencies.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </SelectField>
        </Box>
      )}
    </Box>
  )
}
