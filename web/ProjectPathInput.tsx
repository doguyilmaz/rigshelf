import { Autocomplete } from '@base-ui/react/autocomplete';
import { ChevronDown, FolderOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrowseDirectoryButton } from './DirectoryPathInput';
import { t } from './i18n';
import { ProjectStamp } from './ProjectIdentity';

interface ProjectOption {
  stacks?: string[];
  name: string;
  path: string;
}
export function ProjectPathInput({
  value,
  onValueChange,
  projects,
  onCommit,
  active = true,
}: {
  value: string;
  onValueChange: (value: string) => void;
  projects: ProjectOption[];
  onCommit?: (value: string) => void;
  active?: boolean;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!active) setOpen(false);
  }, [active]);
  const { contains } = Autocomplete.useFilter();
  return (
    <div
      className="directory-field project-directory-field"
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }}
    >
      <Autocomplete.Root
        items={projects}
        value={value}
        onValueChange={(next, details) => {
          onValueChange(next);
          if (details.reason === 'item-press') onCommit?.(next);
        }}
        itemToStringValue={(project) => project.path}
        filter={(project, query) => contains(project.name, query) || contains(project.path, query)}
        open={open}
        onOpenChange={setOpen}
        openOnInputClick
      >
        <Autocomplete.InputGroup className="path-input">
          <FolderOpen size={18} aria-hidden="true" />
          <Autocomplete.Input id="project-path" placeholder="~/Developer/my-next-project" />
          <Autocomplete.Trigger className="path-trigger" aria-label={t('Show known projects')}>
            <ChevronDown size={15} />
          </Autocomplete.Trigger>
        </Autocomplete.InputGroup>
        <Autocomplete.Portal>
          <Autocomplete.Positioner
            className="select-positioner"
            sideOffset={6}
            align="start"
            positionMethod="fixed"
          >
            <Autocomplete.Popup className="select-popup">
              <Autocomplete.Empty className="select-empty">
                {t('New folder? Keep typing its path.')}
              </Autocomplete.Empty>
              <Autocomplete.List className="select-list">
                {(project: ProjectOption) => (
                  <Autocomplete.Item className="select-option" key={project.path} value={project}>
                    <ProjectStamp stacks={project.stacks ?? []} small />
                    <span className="select-option-copy">
                      <span>{project.name}</span>
                      <small>{project.path}</small>
                    </span>
                  </Autocomplete.Item>
                )}
              </Autocomplete.List>
            </Autocomplete.Popup>
          </Autocomplete.Positioner>
        </Autocomplete.Portal>
      </Autocomplete.Root>
      <BrowseDirectoryButton
        active={active}
        label={t('Browse project directory')}
        initialPath={value}
        onSelect={(next) => {
          onValueChange(next);
          onCommit?.(next);
        }}
      />
    </div>
  );
}
