import type { ReactNode } from 'react';
import { t } from '../i18n';
import type { PageProps } from '../main';

export function Assistant(_props: PageProps): ReactNode {
  return (
    <div className="rs-page">
      <header className="rs-page-head">
        <div>
          <h1>{t('Assistant')}</h1>
          <p>{t('Ask about your library, review assets and write new ones.')}</p>
        </div>
      </header>
    </div>
  );
}
