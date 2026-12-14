import { type ElementType, type ReactNode, useState } from 'react';
import type { ProjectSummary } from '../../src/core/workbench-state';
import type { AssetSummary } from '../../src/services/asset-model';
import { AddToKitDialog } from './AddToKitDialog';
import { CopyToProjectDialog, InstallDialog } from './InstallDialog';

export interface AssetActions {
  installing?: AssetSummary;
  kitting?: AssetSummary;
  install: (asset: AssetSummary) => void;
  addToKit: (asset: AssetSummary) => void;
  close: () => void;
}

export function useAssetActions(): AssetActions {
  const [installing, setInstalling] = useState<AssetSummary>();
  const [kitting, setKitting] = useState<AssetSummary>();
  return {
    installing,
    kitting,
    install: setInstalling,
    addToKit: setKitting,
    close: () => {
      setInstalling(undefined);
      setKitting(undefined);
    },
  };
}

/** The install and add-to-kit dialogs an item can open, wherever it is shown. */
export function AssetActionDialogs({
  actions,
  projects,
  defaultProviders,
  notify,
  Presence,
}: {
  actions: AssetActions;
  projects: ProjectSummary[];
  defaultProviders: string[];
  notify: (text: string, error?: boolean) => void;
  Presence: ElementType<{ children: ReactNode }>;
}): ReactNode {
  const { installing, kitting, close } = actions;
  return (
    <>
      <Presence>
        {kitting && <AddToKitDialog asset={kitting} notify={notify} onClose={close} />}
      </Presence>
      <Presence>
        {installing?.documentId && (
          <CopyToProjectDialog
            asset={installing}
            projects={projects}
            notify={notify}
            onClose={close}
          />
        )}
        {installing?.entryId && (
          <InstallDialog
            asset={installing}
            projects={projects}
            defaultProviders={defaultProviders}
            notify={notify}
            onClose={close}
          />
        )}
      </Presence>
    </>
  );
}
