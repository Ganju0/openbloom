import React from 'react';
import styles from './index.module.scss';

const Doom: React.FC = () => (
  <div className={styles.app} data-testid="doom-app">
    <iframe
      className={styles.frame}
      src="/vendor/freedoom/index.html"
      title="Freedoom"
      allow="fullscreen; autoplay; gamepad"
    />
  </div>
);

export default Doom;
