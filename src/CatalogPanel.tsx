import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import ButtonBase from '@mui/material/ButtonBase'
import Checkbox from '@mui/material/Checkbox'
import Chip from '@mui/material/Chip'
import FormControlLabel from '@mui/material/FormControlLabel'
import IconButton from '@mui/material/IconButton'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import { CatalogEditor } from './CatalogEditor'
import { MissingInvoiceNote } from './ClientBillingFields'
import { useTranslation } from './i18n'
import { setCatalogArchived, subscribeToCatalog, subscribeToPersonBilling, type Catalog } from './lib/catalog'
import {
  CATALOG_KINDS,
  activeProjectCounts,
  filterCatalogRecords,
  groupProjectsByClient,
  groupTasksByProject,
  projectSearchText,
  taskSearchText,
  type CatalogKind,
  type CatalogRecord,
} from './lib/catalogList'
import { missingInvoiceFields, type PersonBillingDetails } from './lib/clientBilling'
import { readableError } from './lib/errors'
import { isFeatureEnabled } from './lib/featureFlags'
import { formatHoursInput } from './lib/hours'
import { BillableChip, EmptyState, FormMessage, LoadingState, SectionCard, SectionHeading } from './ui'

type EditorState = { key: number; open: boolean; record?: CatalogRecord; defaultProjectId?: string }
type Project = Catalog['projects'][number]
type Task = Catalog['tasks'][number]

// Owners and managers create, edit, archive, and restore the clients, projects, and tasks that members track time
// against. With the `invoicing` feature they also keep clients' billing details here.
export function CatalogPanel({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const invoicing = isFeatureEnabled('invoicing')
  const [catalog, setCatalog] = useState<Catalog | undefined>()
  // Private persons' billing details; undefined while loading or when invoicing is off.
  const [personBilling, setPersonBilling] = useState<Map<string, PersonBillingDetails> | undefined>()
  const [kind, setKind] = useState<CatalogKind>('clients')
  const [query, setQuery] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  // Groups the user folded: `projects:<client ID>` on the Projects tab and `tasks:<project ID>` on the Tasks tab, with
  // an empty ID for "No client" and "No project".
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  // The editor stays mounted while it closes, so the drawer can animate out; a new key starts a fresh form.
  const [editor, setEditor] = useState<EditorState>({ key: 0, open: false })
  const [menu, setMenu] = useState<{ anchor: HTMLElement; record: CatalogRecord } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => subscribeToCatalog(workspaceId, setCatalog, (issue) => setError(readableError(issue))), [workspaceId])
  useEffect(() => {
    if (!invoicing) return
    return subscribeToPersonBilling(workspaceId, setPersonBilling, (issue) => setError(readableError(issue)))
  }, [invoicing, workspaceId])
  // The editor waits for persons' details too, so saving a person client never blanks details that were still loading.
  const editorReady = !!catalog && (!invoicing || !!personBilling)

  const records: readonly CatalogRecord[] = catalog?.[kind] ?? []
  const clientNames = useMemo(
    () => new Map((catalog?.clients ?? []).map((client) => [client.id, client.name])),
    [catalog],
  )
  const projectNames = useMemo(
    () => new Map((catalog?.projects ?? []).map((project) => [project.id, project.name])),
    [catalog],
  )
  const { visible, total } = filterCatalogRecords(
    records,
    { query, showArchived },
    kind === 'projects'
      ? (record) => projectSearchText(record as Project, clientNames)
      : kind === 'tasks'
        ? (record) => taskSearchText(record as Task, projectNames)
        : undefined,
  )
  const searching = query.trim() !== ''
  const projectGroups = kind === 'projects' ? groupProjectsByClient(visible as Project[], catalog?.clients ?? []) : []
  // Without a search, empty active projects are listed too, so their first task can be added from the group.
  const taskGroups = kind === 'tasks' && catalog ? groupTasksByProject(visible as Task[], catalog, !searching) : []
  const projectCounts = useMemo(() => activeProjectCounts(catalog?.projects ?? []), [catalog])

  function changeKind(next: CatalogKind | null) {
    if (!next || next === kind) return
    setKind(next)
    setQuery('')
    setNotice('')
  }

  function toggleGroup(id: string | null) {
    const key = `${kind}:${id ?? ''}`
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  function openEditor(record?: CatalogRecord, defaultProjectId?: string) {
    setError('')
    setNotice('')
    setEditor((current) => ({ key: current.key + 1, open: true, record, defaultProjectId }))
  }

  function closeEditor() {
    setEditor((current) => ({ ...current, open: false }))
  }

  async function archive(record: CatalogRecord, archived: boolean) {
    setPending(true)
    setError('')
    setNotice('')
    try {
      await setCatalogArchived(workspaceId, kind, record.id, archived)
      setNotice(
        archived
          ? t('catalog.archivedNotice', { name: record.name })
          : t('catalog.restoredNotice', { name: record.name }),
      )
    } catch (issue) {
      setError(readableError(issue))
    } finally {
      setPending(false)
    }
  }

  function runMenuAction(action: (record: CatalogRecord) => void) {
    if (!menu) return
    const { record } = menu
    setMenu(null)
    action(record)
  }

  function detailFor(record: CatalogRecord): string {
    if (kind === 'clients') {
      const count = projectCounts.get(record.id) ?? 0
      return count === 0 ? t('catalog.noActiveProjects') : t('catalog.activeProjects', { count })
    }
    return (record as Project).description
  }

  const archivedCount = records.filter((record) => record.archived).length

  return (
    <SectionCard labelledBy="catalog-heading" testId="catalog">
      <SectionHeading
        id="catalog-heading"
        level={1}
        kicker={t('catalog.kicker')}
        title={t('catalog.title')}
        action={
          <Button variant="contained" onClick={() => openEditor()} disabled={!catalog} data-testid="catalog-add">
            {t(`catalog.kinds.${kind}.add`)}
          </Button>
        }
      />
      <ToggleButtonGroup
        aria-label={t('catalog.kindLabel')}
        exclusive
        size="small"
        color="primary"
        value={kind}
        onChange={(_, value: CatalogKind | null) => changeKind(value)}
        sx={{ mt: 2.5 }}
      >
        {CATALOG_KINDS.map((item) => (
          <ToggleButton key={item} value={item} sx={{ px: 2 }}>
            {t(`catalog.kinds.${item}.tab`)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {notice && (
        <FormMessage severity="success" testId="catalog-notice">
          {notice}
        </FormMessage>
      )}

      <Box component="section" aria-label={t(`catalog.kinds.${kind}.section`)} sx={{ mt: 2 }}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          sx={{ alignItems: { xs: 'stretch', sm: 'center' }, gap: { xs: 0.5, sm: 2 }, mb: 1 }}
        >
          <TextField
            size="small"
            type="search"
            label={t('catalog.search')}
            placeholder={t(`catalog.kinds.${kind}.searchPlaceholder`)}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            slotProps={{ inputLabel: { shrink: true } }}
            sx={{ flex: 1 }}
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={showArchived}
                onChange={(event) => setShowArchived(event.target.checked)}
              />
            }
            label={t('catalog.showArchived')}
            sx={{ mr: 0 }}
          />
        </Stack>

        {!catalog ? (
          <LoadingState label={t(`catalog.kinds.${kind}.loading`)} sx={{ py: 6 }} />
        ) : records.length === 0 ? (
          <EmptyState
            size="large"
            icon="catalog"
            testId="catalog-empty"
            title={t(`catalog.kinds.${kind}.empty`)}
            description={t(`catalog.kinds.${kind}.emptyHint`)}
            action={
              <Button variant="contained" onClick={() => openEditor()} data-testid="catalog-add-first">
                {t(`catalog.kinds.${kind}.addFirst`)}
              </Button>
            }
          />
        ) : total === 0 ? (
          <EmptyState
            icon="archive"
            testId="catalog-all-archived"
            title={t(`catalog.kinds.${kind}.allArchived`)}
            action={<Button onClick={() => setShowArchived(true)}>{t('catalog.showArchived')}</Button>}
          />
        ) : (
          <>
            <Typography variant="caption" color="text.secondary" component="p" role="status" sx={{ mb: 0.5 }}>
              {t(`catalog.kinds.${kind}.count`, { visible: visible.length, count: total })}
              {!showArchived &&
                archivedCount > 0 &&
                ` · ${t(`catalog.kinds.${kind}.archivedHidden`, { count: archivedCount })}`}
            </Typography>
            {visible.length === 0 ? (
              <EmptyState
                icon="search"
                testId="catalog-no-matches"
                title={t(`catalog.kinds.${kind}.noMatch`, { query: query.trim() })}
                action={
                  <Button onClick={() => setQuery('')} data-testid="catalog-clear-search">
                    {t('common.clearSearch')}
                  </Button>
                }
              />
            ) : kind === 'projects' ? (
              projectGroups.map((group) => (
                <CatalogGroup
                  key={group.clientId ?? ''}
                  id={`projects-${group.clientId ?? 'none'}`}
                  name={group.clientId ? group.name : t('catalog.noClient')}
                  archived={group.clientArchived}
                  count={group.projects.length}
                  countLabel={t('catalog.kinds.projects.groupCount', { count: group.projects.length })}
                  expanded={!collapsed.has(`projects:${group.clientId ?? ''}`)}
                  onToggle={() => toggleGroup(group.clientId)}
                >
                  {group.projects.map((project) => (
                    <CatalogRow
                      key={project.id}
                      record={project}
                      kind="projects"
                      detail={project.description}
                      singleLineDetail
                      color={project.color}
                      estimateMinutes={project.estimateMinutes}
                      onOpen={() => openEditor(project)}
                      onMenu={(anchor) => setMenu({ anchor, record: project })}
                    />
                  ))}
                </CatalogGroup>
              ))
            ) : kind === 'tasks' ? (
              taskGroups.map(({ projectId, ...group }) => (
                <CatalogGroup
                  key={projectId ?? ''}
                  id={`tasks-${projectId ?? 'none'}`}
                  name={projectId ? group.name : t('catalog.noProject')}
                  detail={group.clientName ?? undefined}
                  color={group.color ?? undefined}
                  archived={group.projectArchived}
                  count={group.tasks.length}
                  countLabel={t('catalog.kinds.tasks.groupCount', { count: group.tasks.length })}
                  expanded={!collapsed.has(`tasks:${projectId ?? ''}`)}
                  onToggle={() => toggleGroup(projectId)}
                  action={
                    projectId && !group.projectArchived ? (
                      <Button
                        size="small"
                        aria-label={t('catalog.addTaskTo', { name: group.name })}
                        onClick={() => openEditor(undefined, projectId)}
                        sx={{ flexShrink: 0 }}
                      >
                        {t('catalog.addTask')}
                      </Button>
                    ) : undefined
                  }
                  emptyText={t('catalog.noTasksYet')}
                  indent
                >
                  {group.tasks.map((task) => (
                    <CatalogRow
                      key={task.id}
                      record={task}
                      kind="tasks"
                      detail=""
                      billable={task.billable}
                      estimateMinutes={task.estimateMinutes}
                      onOpen={() => openEditor(task)}
                      onMenu={(anchor) => setMenu({ anchor, record: task })}
                    />
                  ))}
                </CatalogGroup>
              ))
            ) : (
              <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {visible.map((record) => (
                  <CatalogRow
                    key={record.id}
                    record={record}
                    kind={kind}
                    detail={detailFor(record)}
                    note={
                      invoicing && personBilling && !record.archived ? (
                        <MissingInvoiceNote
                          missing={missingInvoiceFields(
                            (record as Catalog['clients'][number]).billing,
                            personBilling.get(record.id),
                          )}
                        />
                      ) : undefined
                    }
                    onOpen={() => openEditor(record)}
                    onMenu={(anchor) => setMenu({ anchor, record })}
                  />
                ))}
              </Box>
            )}
          </>
        )}
      </Box>

      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem onClick={() => runMenuAction((record) => openEditor(record))}>{t('catalog.edit')}</MenuItem>
        <MenuItem disabled={pending} onClick={() => runMenuAction((record) => void archive(record, !record.archived))}>
          {menu?.record.archived ? t('catalog.restore') : t('catalog.archive')}
        </MenuItem>
      </Menu>

      {catalog && editorReady && (
        <CatalogEditor
          key={editor.key}
          open={editor.open}
          kind={kind}
          record={editor.record}
          defaultProjectId={editor.defaultProjectId}
          workspaceId={workspaceId}
          catalog={catalog}
          personBilling={invoicing ? personBilling : undefined}
          onClose={closeEditor}
          onSaved={(message) => {
            closeEditor()
            setNotice(message)
          }}
        />
      )}
    </SectionCard>
  )
}

/** A collapsible group of catalog rows, such as the projects of one client or the tasks of one project. */
function CatalogGroup({
  id,
  name,
  detail,
  color,
  archived,
  count,
  countLabel,
  expanded,
  onToggle,
  action,
  emptyText,
  indent = false,
  children,
}: {
  /** Unique within the page, for the list's element ID. */
  id: string
  name: string
  /** A muted line under the name, such as the project's client. */
  detail?: string
  /** Shows a color dot before the name. */
  color?: string
  archived: boolean
  count: number
  /** The count as text, such as "3 projects". */
  countLabel: string
  expanded: boolean
  onToggle: () => void
  /** A control beside the group header, such as "Add task". */
  action?: ReactNode
  /** Shown in an expanded group without rows. */
  emptyText?: string
  /** Indents the rows under the header. */
  indent?: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const listId = `catalog-group-${id}`
  return (
    <Box component="section" aria-label={name} sx={{ mt: 1 }}>
      <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5, minWidth: 0 }}>
        <ButtonBase
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={listId}
          sx={{
            flex: 1,
            minWidth: 0,
            justifyContent: 'flex-start',
            alignItems: 'flex-start',
            gap: 1,
            py: 1,
            px: 0.5,
            borderRadius: 1,
            textAlign: 'left',
            '&:hover': { bgcolor: 'action.hover' },
          }}
        >
          <Box component="span" aria-hidden sx={{ width: 12, flexShrink: 0, color: 'text.secondary' }}>
            {expanded ? '▾' : '▸'}
          </Box>
          {color && (
            <Box
              component="span"
              aria-hidden
              sx={{ width: 10, height: 10, flexShrink: 0, mt: '5px', borderRadius: '50%', bgcolor: color }}
            />
          )}
          <Box component="span" sx={{ display: 'block', minWidth: 0 }}>
            <Box component="span" sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1 }}>
              <Typography component="span" variant="body2" sx={{ fontWeight: 650, overflowWrap: 'anywhere' }}>
                {name}
                {archived && ` ${t('catalog.archivedSuffix')}`}
              </Typography>
              <Typography component="span" variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                {countLabel}
              </Typography>
            </Box>
            {detail && (
              <Typography
                component="span"
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', overflowWrap: 'anywhere' }}
              >
                {detail}
              </Typography>
            )}
          </Box>
        </ButtonBase>
        {action}
      </Stack>
      {expanded && (
        <Box component="ul" id={listId} sx={{ listStyle: 'none', m: 0, p: 0, pl: indent ? 2 : 0 }}>
          {count === 0 && emptyText ? (
            <Typography
              component="li"
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', py: 1.25, px: 1 }}
            >
              {emptyText}
            </Typography>
          ) : (
            children
          )}
        </Box>
      )}
    </Box>
  )
}

function CatalogRow({
  record,
  kind,
  detail,
  singleLineDetail = false,
  billable = false,
  color,
  estimateMinutes,
  note,
  onOpen,
  onMenu,
}: {
  record: CatalogRecord
  kind: CatalogKind
  detail: string
  /** Cuts the detail to one line, for long text such as a project description. */
  singleLineDetail?: boolean
  billable?: boolean
  /** Shows a color dot before the name. */
  color?: string
  estimateMinutes?: number | null
  /** A line under the detail, such as what a client's invoices still need. */
  note?: ReactNode
  onOpen: () => void
  onMenu: (anchor: HTMLElement) => void
}) {
  const { t } = useTranslation()
  const estimate = estimateMinutes ? formatHoursInput(estimateMinutes) : ''
  return (
    <Box
      component="li"
      data-testid="catalog-row"
      data-kind={kind}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 0.5,
        borderBottom: 1,
        borderColor: 'divider',
        minWidth: 0,
        opacity: record.archived ? 0.7 : undefined,
      }}
    >
      <ButtonBase
        onClick={onOpen}
        data-testid="catalog-row-open"
        sx={{
          flex: 1,
          minWidth: 0,
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'flex-start',
          gap: 1.25,
          textAlign: 'left',
          py: 1.25,
          px: 1,
          borderRadius: 1,
          '&:hover': { bgcolor: 'action.hover' },
        }}
      >
        {/* A hidden prefix, not an aria-label: the name keeps the visible text (and the Archived chip), for voice
            control users. */}
        <Box component="span" sx={visuallyHiddenSx}>
          {`${t(`catalog.kinds.${kind}.edit`)} `}
        </Box>
        {color && (
          <Box
            component="span"
            aria-hidden
            sx={{ width: 10, height: 10, flexShrink: 0, mt: '5px', borderRadius: '50%', bgcolor: color }}
          />
        )}
        <Box component="span" sx={{ display: 'block', flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5, minWidth: 0 }}>
            <Typography component="span" variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
              {record.name}
            </Typography>
            {billable && <BillableChip />}
            {record.archived && (
              <Chip size="small" variant="outlined" label={t(`catalog.kinds.${kind}.archivedChip`)} />
            )}
          </Stack>
          {detail && (
            <Typography
              component="span"
              variant="caption"
              color="text.secondary"
              noWrap={singleLineDetail}
              sx={{ display: 'block', overflowWrap: singleLineDetail ? undefined : 'anywhere' }}
            >
              {detail}
            </Typography>
          )}
          {note}
        </Box>
        {estimate && (
          <Typography
            component="span"
            variant="caption"
            color="text.secondary"
            sx={{ flexShrink: 0, whiteSpace: 'nowrap', mt: '2px', fontVariantNumeric: 'tabular-nums' }}
          >
            {t('catalog.estimate', { value: estimate })}
          </Typography>
        )}
      </ButtonBase>
      <IconButton
        aria-label={t('catalog.moreActions', { name: record.name })}
        aria-haspopup="menu"
        onClick={(event) => onMenu(event.currentTarget)}
        sx={{ flex: '0 0 auto' }}
      >
        ⋯
      </IconButton>
    </Box>
  )
}

const visuallyHiddenSx = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const
