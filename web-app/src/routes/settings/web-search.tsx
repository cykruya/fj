import { useId, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { ChevronsUpDown } from 'lucide-react'
import {
  webSearch,
  type SearchResult,
  type WebSearchPreset,
} from '@janhq/tauri-plugin-websearch-api'
import { route } from '@/constants/routes'
import HeaderPage from '@/containers/HeaderPage'
import SettingsMenu from '@/containers/SettingsMenu'
import { Card, CardItem } from '@/containers/Card'
import { Switch } from '@/components/ui/switch'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SecretInput } from '@/components/ui/secret-input'
import { Textarea } from '@/components/ui/textarea'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTranslation } from '@/i18n/react-i18next-compat'
import {
  isSiteConfigured,
  useWebSearchConfig,
  WEB_SEARCH_PRESETS,
  type WebSearchSite,
} from '@/hooks/useWebSearchConfig'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const Route = createFileRoute(route.settings.web_search as any)({
  component: WebSearchContent,
})

const errorText = (error: unknown): string =>
  error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : String(error)

type TextField = Exclude<keyof WebSearchSite, 'method' | 'format'>

function WebSearchContent() {
  const { t } = useTranslation()
  const formId = useId()
  const {
    webSearchEnabled,
    site,
    apiKey,
    setWebSearchEnabled,
    setSite,
    setApiKey,
    applyPreset,
  } = useWebSearchConfig()
  const configured = isSiteConfigured({ site })

  // What the last applied preset leaves for the user to fill in. Only a hint
  // shown next to those fields until the page is left.
  const [todo, setTodo] = useState<string[]>([])
  const [testQuery, setTestQuery] = useState('')
  const [testing, setTesting] = useState(false)
  const [test, setTest] = useState<
    { results: SearchResult[] } | { error: string } | null
  >(null)

  const fillInPreset = (preset: WebSearchPreset) => {
    applyPreset(preset)
    setTodo(preset.todo ?? [])
    setTest(null)
  }

  const runTest = async () => {
    setTesting(true)
    setTest(null)
    try {
      const results = await webSearch(testQuery.trim(), undefined, {
        ...site,
        api_key: apiKey,
      })
      setTest({ results })
    } catch (error) {
      setTest({ error: errorText(error) })
    } finally {
      setTesting(false)
    }
  }

  const label = (field: string, text: string) => (
    <label
      htmlFor={`${formId}-${field}`}
      className="flex items-center gap-2 text-sm font-medium text-foreground"
    >
      {text}
      {todo.includes(field) && (
        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs font-normal text-primary">
          {t('settings:webSearch.fillIn')}
        </span>
      )}
    </label>
  )

  const textField = (
    field: TextField,
    options: { hint?: string; placeholder?: string; rows?: number } = {}
  ) => {
    const shared = {
      'id': `${formId}-${field}`,
      'data-testid': `web-search-${field}`,
      'value': site[field],
      'placeholder': options.placeholder,
      'spellCheck': false,
      'autoComplete': 'off',
    }
    return (
      <div className="space-y-1.5">
        {label(field, t(`settings:webSearch.field.${field}`))}
        {options.rows ? (
          <Textarea
            {...shared}
            rows={options.rows}
            className="font-mono text-xs"
            onChange={(e) => setSite({ [field]: e.target.value })}
          />
        ) : (
          <Input
            {...shared}
            onChange={(e) => setSite({ [field]: e.target.value })}
          />
        )}
        {options.hint && (
          <p className="text-xs text-muted-foreground">{options.hint}</p>
        )}
      </div>
    )
  }

  const choice = <Name extends 'method' | 'format'>(
    field: Name,
    options: { value: WebSearchSite[Name]; label: string }[],
    hint?: string
  ) => (
    <div className="space-y-1.5">
      <span className="text-sm font-medium text-foreground">
        {t(`settings:webSearch.field.${field}`)}
      </span>
      <RadioGroup
        value={site[field]}
        onValueChange={(value) => setSite({ [field]: value })}
        className="flex flex-row gap-4"
      >
        {options.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-center gap-2 text-sm"
          >
            <RadioGroupItem value={option.value} />
            {option.label}
          </label>
        ))}
      </RadioGroup>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )

  return (
    <div className="flex flex-col h-svh w-full">
      <HeaderPage>
        <div className="flex items-center gap-2 w-full">
          <span className="font-medium text-base font-studio">
            {t('common:settings')}
          </span>
        </div>
      </HeaderPage>
      <div className="flex h-[calc(100%-60px)]">
        <SettingsMenu />
        <div className="p-4 pt-0 w-full overflow-y-auto">
          <div className="flex flex-col justify-between gap-4 gap-y-3 w-full">
            <Card
              header={
                <div className="flex items-center justify-between">
                  <h1 className="text-foreground font-studio font-medium text-base mb-2">
                    {t('settings:webSearch.title')}
                  </h1>
                  <Switch
                    aria-label={t('settings:webSearch.enable')}
                    checked={webSearchEnabled && configured}
                    disabled={!configured}
                    onCheckedChange={setWebSearchEnabled}
                  />
                </div>
              }
            >
              <CardItem
                title={t('settings:webSearch.enable')}
                description={t(
                  configured
                    ? 'settings:webSearch.enableDesc'
                    : 'settings:webSearch.notConfigured'
                )}
              />
              <CardItem
                title={t('settings:webSearch.preset')}
                description={t('settings:webSearch.presetDesc')}
                actions={
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="justify-between gap-2"
                        data-testid="web-search-preset"
                      >
                        {t('settings:webSearch.presetSelect')}
                        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground ml-2" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      {WEB_SEARCH_PRESETS.map((preset) => (
                        <DropdownMenuItem
                          key={preset.id}
                          className="cursor-pointer my-0.5"
                          onClick={() => fillInPreset(preset)}
                        >
                          <span className="truncate">{preset.label}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                }
              />
            </Card>

            <Card title={t('settings:webSearch.request')}>
              <div className="space-y-4">
                {textField('name')}
                {textField('url', {
                  hint: t('settings:webSearch.urlDesc'),
                  placeholder: 'https://search.example/?q={query}&n={count}',
                })}
                {choice('method', [
                  { value: 'GET', label: 'GET' },
                  { value: 'POST', label: 'POST' },
                ])}
                {textField('headers', {
                  rows: 3,
                  hint: t('settings:webSearch.headersDesc'),
                  placeholder: 'Authorization: Bearer {api_key}',
                })}
                {site.method === 'POST' &&
                  textField('body', {
                    rows: 8,
                    hint: t('settings:webSearch.bodyDesc'),
                    placeholder: '{ "q": "{query}", "count": {count} }',
                  })}
                <div className="space-y-1.5">
                  {label('api_key', t('settings:webSearch.apiKey'))}
                  <SecretInput
                    id={`${formId}-api_key`}
                    data-testid="web-search-api_key"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    {t('settings:webSearch.apiKeyDesc')}
                  </p>
                </div>
              </div>
            </Card>

            <Card title={t('settings:webSearch.response')}>
              <div className="space-y-4">
                {choice(
                  'format',
                  [
                    { value: 'json', label: 'JSON' },
                    { value: 'xml', label: 'XML / RSS' },
                    { value: 'html', label: 'HTML' },
                  ],
                  t(
                    site.format === 'html'
                      ? 'settings:webSearch.formatHtmlDesc'
                      : 'settings:webSearch.formatPathDesc'
                  )
                )}
                {textField('results')}
                <div className="grid grid-cols-2 gap-4">
                  {textField('title')}
                  {textField('link')}
                  {textField('snippet')}
                  {textField('date')}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t('settings:webSearch.alternativesDesc')}
                </p>
              </div>
            </Card>

            <Card title={t('settings:webSearch.test')}>
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (testQuery.trim() && !testing) runTest()
                }}
              >
                <Input
                  value={testQuery}
                  onChange={(e) => setTestQuery(e.target.value)}
                  placeholder={t('settings:webSearch.testPlaceholder')}
                  data-testid="web-search-test-query"
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={testing || !testQuery.trim()}
                >
                  {t(
                    testing
                      ? 'settings:webSearch.testing'
                      : 'settings:webSearch.testRun'
                  )}
                </Button>
              </form>
              {test && 'error' in test && (
                <p
                  role="alert"
                  className="mt-3 text-sm text-destructive wrap-break-word"
                >
                  {test.error}
                </p>
              )}
              {test && 'results' in test && (
                <div className="mt-3 space-y-3" role="status">
                  {test.results.length === 0 && (
                    <p>{t('settings:webSearch.testEmpty')}</p>
                  )}
                  {test.results.map((result) => (
                    <div key={result.url} className="text-sm">
                      <p className="font-medium text-foreground">
                        {result.title}
                      </p>
                      <p className="truncate text-xs">{result.url}</p>
                      <p className="line-clamp-2 text-xs">{result.snippet}</p>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}
