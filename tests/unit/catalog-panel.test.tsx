// @vitest-environment jsdom
import { ThemeProvider } from '@mui/material/styles'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CatalogPanel } from '../../src/CatalogPanel'
import { changeAppLanguage } from '../../src/i18n'
import type { Catalog } from '../../src/lib/catalog'
import type { CompanyBilling, PersonBillingDetails } from '../../src/lib/clientBilling'
import { PALETTES } from '../../src/palettes'
import { createAppTheme } from '../../src/theme'

let catalog: Catalog
let personBilling: Map<string, PersonBillingDetails>
const saveCatalogRecord = vi.fn()
const setCatalogArchived = vi.fn()

vi.mock('../../src/lib/catalog', () => ({
  subscribeToCatalog: (_workspaceId: string, onChange: (catalog: Catalog) => void) => {
    onChange(catalog)
    return () => {}
  },
  subscribeToPersonBilling: (_workspaceId: string, onChange: (details: Map<string, PersonBillingDetails>) => void) => {
    onChange(personBilling)
    return () => {}
  },
  saveCatalogRecord: (...args: unknown[]) => saveCatalogRecord(...args),
  setCatalogArchived: (...args: unknown[]) => setCatalogArchived(...args),
}))

function renderPanel() {
  return render(
    <ThemeProvider theme={createAppTheme(PALETTES.forest)}>
      <CatalogPanel workspaceId="w1" />
    </ThemeProvider>,
  )
}

function project(id: string, name: string, clientId: string | null): Catalog['projects'][number] {
  return { id, name, clientId, description: '', color: '#668a6b', estimateMinutes: null, archived: false }
}

const rowTexts = () =>
  within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((row) => row.textContent)
const searchBox = () => screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement

beforeEach(() => {
  catalog = {
    clients: [
      { id: 'c1', name: 'Northwind', archived: false },
      { id: 'c2', name: 'Acme', archived: false },
      { id: 'c3', name: 'Globex', archived: true },
    ],
    projects: [project('p1', 'Site', 'c1'), project('p2', 'App', 'c1')],
    tasks: [],
  }
  personBilling = new Map()
  saveCatalogRecord.mockReset().mockResolvedValue('new-id')
  setCatalogArchived.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('CatalogPanel', () => {
  it('lists active clients by name with their active project count, and searches by name', async () => {
    const user = userEvent.setup()
    renderPanel()
    expect(rowTexts()).toEqual([
      expect.stringContaining('AcmeNo active projects'),
      expect.stringContaining('Northwind2 active projects'),
    ])
    expect(screen.getByRole('status').textContent).toBe('2 of 2 clients · 1 archived hidden')

    await user.type(searchBox(), 'NORTH')
    expect(rowTexts()).toHaveLength(1)
    expect(screen.getByRole('status').textContent).toContain('1 of 2 clients')

    await user.clear(searchBox())
    await user.type(searchBox(), 'initech')
    expect(screen.getByText('No clients match “initech”')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect((searchBox() as HTMLInputElement).value).toBe('')
    expect(rowTexts()).toHaveLength(2)
  })

  it('adds a client in a drawer and keeps the search', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.type(searchBox(), 'acme')
    await user.click(screen.getByRole('button', { name: 'Add client' }))
    const drawer = screen.getByRole('dialog', { name: 'New client' })
    await user.click(within(drawer).getByRole('button', { name: 'Add client' }))
    expect(within(drawer).getByText('Enter a name for this client.')).toBeTruthy()
    expect(saveCatalogRecord).not.toHaveBeenCalled()

    await user.type(within(drawer).getByRole('textbox', { name: /Name/ }), 'Initech')
    await user.click(within(drawer).getByRole('button', { name: 'Add client' }))
    expect(saveCatalogRecord).toHaveBeenCalledWith(
      'w1',
      'clients',
      expect.objectContaining({ name: 'Initech' }),
      undefined,
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText('Client added.')).toBeTruthy()
    expect(searchBox().value).toBe('acme')
  })

  it('opens a row for editing and asks before discarding changes', async () => {
    const user = userEvent.setup()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPanel()
    await user.click(screen.getByRole('button', { name: /^Edit client Northwind(?!\S)/ }))
    const drawer = screen.getByRole('dialog', { name: 'Edit client' })
    const name = within(drawer).getByRole('textbox', { name: /Name/ }) as HTMLInputElement
    expect(name.value).toBe('Northwind')

    await user.type(name, ' Ltd')
    await user.keyboard('{Escape}')
    expect(confirm).toHaveBeenCalledWith('Discard your changes to this client?')
    expect(screen.getByRole('dialog', { name: 'Edit client' })).toBeTruthy()

    await user.click(within(drawer).getByRole('button', { name: 'Save changes' }))
    expect(saveCatalogRecord).toHaveBeenCalledWith(
      'w1',
      'clients',
      expect.objectContaining({ name: 'Northwind Ltd' }),
      expect.objectContaining({ id: 'c1' }),
    )
  })

  it('archives and restores from the row menu', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole('button', { name: 'More actions for Acme' }))
    await user.click(screen.getByRole('menuitem', { name: 'Archive' }))
    expect(setCatalogArchived).toHaveBeenCalledWith('w1', 'clients', 'c2', true)

    await user.click(screen.getByRole('checkbox', { name: 'Show archived' }))
    await user.click(screen.getByRole('button', { name: 'More actions for Globex' }))
    await user.click(screen.getByRole('menuitem', { name: 'Restore' }))
    expect(setCatalogArchived).toHaveBeenCalledWith('w1', 'clients', 'c3', false)
  })

  it('keeps an archived client selectable when editing a project that uses it', async () => {
    catalog.projects.push(project('p3', 'Legacy', 'c3'))
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole('button', { name: 'Projects' }))
    await user.click(screen.getByRole('button', { name: /^Edit project Legacy(?!\S)/ }))
    const drawer = screen.getByRole('dialog')
    const client = within(drawer).getByRole('combobox', { name: 'Client' }) as HTMLInputElement
    expect(client.value).toBe('Globex (archived)')

    await user.click(within(drawer).getByRole('button', { name: 'Save changes' }))
    expect(saveCatalogRecord).toHaveBeenCalledWith(
      'w1',
      'projects',
      expect.objectContaining({ clientId: 'c3' }),
      expect.objectContaining({ id: 'p3' }),
    )
  })

  it('groups projects by client with No client last, folds groups, and searches client and description', async () => {
    catalog.projects.push(
      { ...project('p3', 'Brochure', 'c2'), description: 'Print run for the spring fair', estimateMinutes: 450 },
      project('p4', 'Internal', null),
      project('p5', 'Legacy', 'c3'),
    )
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole('button', { name: 'Projects' }))
    const groups = () =>
      within(screen.getByRole('region', { name: 'All projects' }))
        .getAllByRole('region')
        .map((group) => [
          group.getAttribute('aria-label'),
          within(group)
            .queryAllByRole('listitem')
            .map((row) => row.querySelector('.MuiTypography-body2')?.textContent),
        ])
    expect(groups()).toEqual([
      ['Acme', ['Brochure']],
      ['Globex', ['Legacy']],
      ['Northwind', ['App', 'Site']],
      ['No client', ['Internal']],
    ])
    expect(screen.getByRole('button', { name: /Globex \(archived\)/ })).toBeTruthy()
    const brochure = screen.getByRole('button', { name: /^Edit project Brochure(?!\S)/ })
    expect(brochure.textContent).toContain('Print run for the spring fair')
    expect(brochure.textContent).toContain('Est. 7:30')

    const northwind = screen.getByRole('button', { name: /^Northwind/ })
    expect(northwind.getAttribute('aria-expanded')).toBe('true')
    await user.click(northwind)
    expect(northwind.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: /^Edit project Site(?!\S)/ })).toBeNull()
    await user.click(northwind)

    await user.type(searchBox(), 'northwind')
    expect(groups()).toEqual([['Northwind', ['App', 'Site']]])
    await user.clear(searchBox())
    await user.type(searchBox(), 'SPRING')
    expect(groups()).toEqual([['Acme', ['Brochure']]])
    expect(screen.getByRole('status').textContent).toBe('1 of 5 projects')
  })

  it('saves a project with a client, a preset color, and an estimate in hours', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole('button', { name: 'Projects' }))
    await user.click(screen.getByRole('button', { name: 'Add project' }))
    const drawer = screen.getByRole('dialog', { name: 'New project' })
    await user.type(within(drawer).getByRole('textbox', { name: /Name/ }), 'Launch')

    await user.click(within(drawer).getByRole('combobox', { name: 'Client' }))
    const options = screen.getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['No client', 'Acme', 'Northwind'])
    await user.keyboard('acm')
    await user.click(screen.getByRole('option', { name: 'Acme' }))

    const colors = within(drawer).getByRole('group', { name: 'Color' })
    expect((within(colors).getByRole('radio', { name: 'Sage' }) as HTMLInputElement).checked).toBe(true)
    await user.click(within(colors).getByRole('radio', { name: 'Blue' }))
    expect((within(colors).getByRole('radio', { name: 'Blue' }) as HTMLInputElement).checked).toBe(true)

    const estimate = within(drawer).getByRole('textbox', { name: 'Estimate (hours)' }) as HTMLInputElement
    await user.type(estimate, 'abc')
    await user.click(within(drawer).getByRole('button', { name: 'Add project' }))
    expect(within(drawer).getByText('Enter hours like 7.5 or 7:30.')).toBeTruthy()
    expect(saveCatalogRecord).not.toHaveBeenCalled()

    await user.clear(estimate)
    await user.type(estimate, '7.5')
    await user.tab()
    expect(estimate.value).toBe('7:30')
    await user.click(within(drawer).getByRole('button', { name: 'Add project' }))
    expect(saveCatalogRecord).toHaveBeenCalledWith(
      'w1',
      'projects',
      expect.objectContaining({ name: 'Launch', clientId: 'c2', color: '#1565c0', estimateMinutes: 450 }),
      undefined,
    )
  })

  it('accepts estimates over 99 hours and picks a custom color', async () => {
    catalog.projects[0] = { ...catalog.projects[0], color: '#123456', estimateMinutes: 450 }
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPanel()
    await user.click(screen.getByRole('button', { name: 'Projects' }))
    await user.click(screen.getByRole('button', { name: /^Edit project Site(?!\S)/ }))
    const drawer = screen.getByRole('dialog', { name: 'Edit project' })
    const estimate = within(drawer).getByRole('textbox', { name: 'Estimate (hours)' }) as HTMLInputElement
    expect(estimate.value).toBe('7:30')
    const colors = within(drawer).getByRole('group', { name: 'Color' })
    expect((within(colors).getByRole('radio', { name: 'Custom color' }) as HTMLInputElement).checked).toBe(true)
    expect((within(drawer).getByLabelText('Custom color value') as HTMLInputElement).value).toBe('#123456')

    await user.clear(estimate)
    await user.type(estimate, '120:30')
    await user.click(within(drawer).getByRole('button', { name: 'Save changes' }))
    expect(saveCatalogRecord).toHaveBeenCalledWith(
      'w1',
      'projects',
      expect.objectContaining({ color: '#123456', estimateMinutes: 7230 }),
      expect.objectContaining({ id: 'p1' }),
    )
  })

  describe('Tasks tab', () => {
    function task(id: string, name: string, projectId: string, extra: Partial<Catalog['tasks'][number]> = {}) {
      return { id, name, projectId, estimateMinutes: null, billable: false, archived: false, ...extra }
    }

    beforeEach(() => {
      catalog.projects.push({ ...project('p3', 'Brochure', 'c2'), color: '#1565c0' }, project('p4', 'Old site', 'c3'))
      catalog.projects[1] = { ...catalog.projects[1], archived: true }
      catalog.tasks = [
        task('t1', 'Design', 'p1', { billable: true, estimateMinutes: 450 }),
        task('t2', 'Build', 'p1'),
        task('t3', 'Copy', 'p3'),
        task('t4', 'Migrate', 'p2'),
        task('t5', 'Stray', 'gone'),
      ]
    })

    const groups = () =>
      within(screen.getByRole('region', { name: 'All tasks' }))
        .getAllByRole('region')
        .map((group) => [
          group.getAttribute('aria-label'),
          within(group)
            .queryAllByRole('listitem')
            .map((row) => row.querySelector('.MuiTypography-body2')?.textContent ?? row.textContent),
        ])

    async function openTasks() {
      const user = userEvent.setup()
      renderPanel()
      await user.click(screen.getByRole('button', { name: 'Tasks' }))
      return user
    }

    it('groups tasks by project in client order, with empty projects and No project last', async () => {
      const user = await openTasks()
      expect(groups()).toEqual([
        ['Brochure', ['Copy']],
        ['Old site', ['No tasks yet.']],
        ['App', ['Migrate']],
        ['Site', ['Build', 'Design']],
        ['No project', ['Stray']],
      ])
      const site = screen.getByRole('button', { name: /^Site/ })
      expect(site.textContent).toContain('Northwind')
      expect(site.textContent).toContain('2 tasks')
      expect(screen.getByRole('button', { name: /^App \(archived\)/ })).toBeTruthy()
      const design = screen.getByRole('button', { name: /^Edit task Design(?!\S)/ })
      expect(design.textContent).toContain('Billable')
      expect(design.textContent).toContain('Est. 7:30')

      expect(screen.getByRole('button', { name: 'Add task to Site' })).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Add task to App' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Add task to No project' })).toBeNull()

      expect(site.getAttribute('aria-expanded')).toBe('true')
      await user.click(site)
      expect(site.getAttribute('aria-expanded')).toBe('false')
      expect(screen.queryByRole('button', { name: /^Edit task Design(?!\S)/ })).toBeNull()
      await user.click(site)

      await user.type(searchBox(), 'brochure')
      expect(groups()).toEqual([['Brochure', ['Copy']]])
      await user.clear(searchBox())
      await user.type(searchBox(), 'design')
      expect(groups()).toEqual([['Site', ['Design']]])
      expect(screen.getByRole('status').textContent).toBe('1 of 5 tasks')
    })

    it('adds a task from a project group with that project selected, and keeps folded groups', async () => {
      const user = await openTasks()
      await user.click(screen.getByRole('button', { name: /^Brochure/ }))
      await user.click(screen.getByRole('button', { name: 'Add task to Old site' }))
      const drawer = screen.getByRole('dialog', { name: 'New task' })
      expect((within(drawer).getByRole('combobox', { name: /Project/ }) as HTMLInputElement).value).toBe('Old site')

      await user.type(within(drawer).getByRole('textbox', { name: /Name/ }), 'Redirects')
      await user.type(within(drawer).getByRole('textbox', { name: 'Estimate (hours)' }), '1:15')
      await user.click(within(drawer).getByRole('switch', { name: 'Billable' }))
      await user.click(within(drawer).getByRole('button', { name: 'Add task' }))
      expect(saveCatalogRecord).toHaveBeenCalledWith(
        'w1',
        'tasks',
        expect.objectContaining({ name: 'Redirects', projectId: 'p4', estimateMinutes: 75, billable: true }),
        undefined,
      )
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(screen.getByRole('button', { name: /^Brochure/ }).getAttribute('aria-expanded')).toBe('false')
    })

    it('picks the project from a list grouped by client and asks for one', async () => {
      const user = await openTasks()
      await user.click(screen.getByRole('button', { name: 'Add task' }))
      const drawer = screen.getByRole('dialog', { name: 'New task' })
      await user.type(within(drawer).getByRole('textbox', { name: /Name/ }), 'Review')
      await user.click(within(drawer).getByRole('button', { name: 'Add task' }))
      expect(within(drawer).getByText('Choose the project this task belongs to.')).toBeTruthy()

      await user.click(within(drawer).getByRole('combobox', { name: /Project/ }))
      const listbox = screen.getByRole('listbox')
      expect(listbox.textContent).toBe('AcmeBrochureGlobex (archived)Old siteNorthwindSite')
      await user.keyboard('acme')
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Brochure'])
      await user.click(screen.getByRole('option', { name: 'Brochure' }))
      await user.click(within(drawer).getByRole('button', { name: 'Add task' }))
      expect(saveCatalogRecord).toHaveBeenCalledWith(
        'w1',
        'tasks',
        expect.objectContaining({ name: 'Review', projectId: 'p3', billable: false }),
        undefined,
      )
    })

    it('keeps an archived project selectable when editing a task that uses it', async () => {
      const user = await openTasks()
      await user.click(screen.getByRole('button', { name: /^Edit task Migrate(?!\S)/ }))
      const drawer = screen.getByRole('dialog', { name: 'Edit task' })
      expect((within(drawer).getByRole('combobox', { name: /Project/ }) as HTMLInputElement).value).toBe(
        'App (archived)',
      )
      await user.click(within(drawer).getByRole('button', { name: 'Save changes' }))
      expect(saveCatalogRecord).toHaveBeenCalledWith(
        'w1',
        'tasks',
        expect.objectContaining({ projectId: 'p2' }),
        expect.objectContaining({ id: 't4' }),
      )
    })

    it('archives a task from its row menu', async () => {
      const user = await openTasks()
      await user.click(screen.getByRole('button', { name: 'More actions for Copy' }))
      await user.click(screen.getByRole('menuitem', { name: 'Archive' }))
      expect(setCatalogArchived).toHaveBeenCalledWith('w1', 'tasks', 't3', true)
    })
  })

  it('invites adding the first record when a tab is empty', async () => {
    const user = userEvent.setup()
    renderPanel()
    await user.click(screen.getByRole('button', { name: 'Tasks' }))
    expect(screen.getByText(/No tasks yet/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Add your first task' }))
    expect(screen.getByRole('dialog', { name: 'New task' })).toBeTruthy()
  })

  describe('in Polish', () => {
    beforeEach(async () => {
      await changeAppLanguage('pl', { remember: false })
    })

    afterEach(async () => {
      await changeAppLanguage('en', { remember: false })
    })

    it('translates the list, its counts and groups, and the drawer', async () => {
      const user = userEvent.setup()
      catalog.projects.push(project('p3', 'Inbox', null))
      renderPanel()
      expect(screen.getByRole('heading', { name: 'Klienci, projekty i zadania' })).toBeTruthy()
      expect(rowTexts()).toEqual([
        expect.stringContaining('AcmeBrak aktywnych projektów'),
        expect.stringContaining('Northwind2 aktywne projekty'),
      ])
      expect(screen.getByRole('status').textContent).toBe('2 z 2 klientów · 1 zarchiwizowany ukryty')

      await user.click(screen.getByRole('button', { name: 'Projekty' }))
      expect(screen.getByRole('region', { name: 'Bez klienta' }).textContent).toContain('1 projekt')
      expect(screen.getByRole('region', { name: 'Northwind' }).textContent).toContain('2 projekty')

      await user.click(screen.getByRole('button', { name: 'Dodaj projekt' }))
      const drawer = screen.getByRole('dialog', { name: 'Nowy projekt' })
      expect(within(drawer).getByRole('radio', { name: 'Szałwiowy' })).toBeTruthy()
      expect(within(drawer).getByText('Wybrano: Szałwiowy')).toBeTruthy()
      await user.click(within(drawer).getByRole('button', { name: 'Dodaj projekt' }))
      expect(within(drawer).getByText('Wpisz nazwę projektu.')).toBeTruthy()
    })
  })

  describe('billing details (invoicing)', () => {
    const company: CompanyBilling = {
      buyerType: 'company',
      legalName: 'Northwind Sp. z o.o.',
      taxIdKind: 'nip',
      taxId: '5260250274',
      street: 'Prosta 1',
      postcode: '00-001',
      city: 'Warszawa',
      country: 'PL',
      email: 'faktury@northwind.example',
      currency: '',
    }

    it('shows no billing details and saves none while the flag is off', async () => {
      const user = userEvent.setup()
      renderPanel()
      expect(screen.queryByText(/Automatic invoices need/)).toBeNull()
      await user.click(screen.getByRole('button', { name: /^Edit client Acme(?!\S)/ }))
      const drawer = screen.getByRole('dialog', { name: 'Edit client' })
      expect(within(drawer).queryByText('Billing details')).toBeNull()
      await user.type(within(drawer).getByRole('textbox', { name: /Name/ }), ' Corp')
      await user.click(within(drawer).getByRole('button', { name: 'Save changes' }))
      expect(saveCatalogRecord.mock.calls[0]![2]).not.toHaveProperty('billing')
    })

    it('notes what each active client still needs for automatic invoices', () => {
      vi.stubEnv('VITE_FEATURE_INVOICING_ENABLED', 'true')
      catalog.clients[0] = { ...catalog.clients[0]!, billing: company }
      catalog.clients[1] = { ...catalog.clients[1]!, billing: { ...company, taxId: '', city: '' } }
      renderPanel()
      expect(rowTexts()).toEqual([
        expect.stringContaining('AcmeNo active projectsAutomatic invoices need: tax ID, address'),
        expect.not.stringContaining('Automatic invoices need'),
      ])
    })

    it('adds company billing details, checking the NIP, and saves them normalized', async () => {
      vi.stubEnv('VITE_FEATURE_INVOICING_ENABLED', 'true')
      const user = userEvent.setup()
      renderPanel()
      expect(rowTexts()[0]).toContain('Automatic invoices need: billing details')
      await user.click(screen.getByRole('button', { name: /^Edit client Acme(?!\S)/ }))
      const drawer = screen.getByRole('dialog', { name: 'Edit client' })
      await user.click(within(drawer).getByRole('button', { name: 'Add billing details' }))
      expect(within(drawer).getByText('Automatic invoices need: tax ID, address')).toBeTruthy()

      await user.type(within(drawer).getByRole('textbox', { name: 'Tax ID' }), '526-025-02-75')
      await user.type(within(drawer).getByRole('textbox', { name: 'Street and number' }), 'Prosta 1')
      await user.type(within(drawer).getByRole('textbox', { name: 'Postcode' }), '00-001')
      await user.type(within(drawer).getByRole('textbox', { name: 'City' }), 'Warszawa')
      await user.click(within(drawer).getByRole('button', { name: 'Save changes' }))
      expect(within(drawer).getByText(/Enter a valid NIP/)).toBeTruthy()
      expect(saveCatalogRecord).not.toHaveBeenCalled()

      const taxId = within(drawer).getByRole('textbox', { name: 'Tax ID' })
      await user.clear(taxId)
      await user.type(taxId, 'PL 526-025-02-74')
      expect(within(drawer).queryByText(/Automatic invoices need/)).toBeNull()
      await user.click(within(drawer).getByRole('button', { name: 'Save changes' }))
      expect(saveCatalogRecord).toHaveBeenCalledWith(
        'w1',
        'clients',
        expect.objectContaining({
          name: 'Acme',
          billing: {
            billing: {
              buyerType: 'company',
              legalName: '',
              taxIdKind: 'nip',
              taxId: '5260250274',
              street: 'Prosta 1',
              postcode: '00-001',
              city: 'Warszawa',
              country: 'PL',
              email: '',
              currency: '',
            },
            person: null,
          },
        }),
        expect.objectContaining({ id: 'c2' }),
      )
    })

    it("edits a private person's details and removes billing details", async () => {
      vi.stubEnv('VITE_FEATURE_INVOICING_ENABLED', 'true')
      catalog.clients[0] = { ...catalog.clients[0]!, billing: { buyerType: 'person', country: 'DE', currency: 'EUR' } }
      personBilling.set('c1', {
        firstName: 'Anna',
        lastName: '',
        street: 'Hauptstraße 5',
        postcode: '10115',
        city: 'Berlin',
        email: '',
      })
      const user = userEvent.setup()
      renderPanel()
      expect(rowTexts()[1]).toContain('Automatic invoices need: first and last name')

      await user.click(screen.getByRole('button', { name: /^Edit client Northwind(?!\S)/ }))
      const drawer = screen.getByRole('dialog', { name: 'Edit client' })
      expect((within(drawer).getByRole('textbox', { name: 'First name' }) as HTMLInputElement).value).toBe('Anna')
      await user.type(within(drawer).getByRole('textbox', { name: 'Last name' }), 'Schmidt')
      await user.click(within(drawer).getByRole('button', { name: 'Save changes' }))
      expect(saveCatalogRecord).toHaveBeenLastCalledWith(
        'w1',
        'clients',
        expect.objectContaining({
          billing: {
            billing: { buyerType: 'person', country: 'DE', currency: 'EUR' },
            person: {
              firstName: 'Anna',
              lastName: 'Schmidt',
              street: 'Hauptstraße 5',
              postcode: '10115',
              city: 'Berlin',
              email: '',
            },
          },
        }),
        expect.objectContaining({ id: 'c1' }),
      )

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      await user.click(screen.getByRole('button', { name: /^Edit client Northwind(?!\S)/ }))
      const again = screen.getByRole('dialog', { name: 'Edit client' })
      await user.click(within(again).getByRole('button', { name: 'Remove billing details' }))
      expect(within(again).getByRole('button', { name: 'Add billing details' })).toBeTruthy()
      await user.click(within(again).getByRole('button', { name: 'Save changes' }))
      expect(saveCatalogRecord).toHaveBeenLastCalledWith(
        'w1',
        'clients',
        expect.objectContaining({ billing: null }),
        expect.objectContaining({ id: 'c1' }),
      )
    })
  })
})
