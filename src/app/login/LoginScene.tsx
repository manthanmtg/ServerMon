import { memo, useEffect, useRef, type ReactNode } from 'react';
import styles from './login.module.css';

// Stable positions for server rendering and hydration. Keep particles out of the form state.
const particles = Array.from({ length: 88 }, (_, index) => {
  const star = index < 32;
  const size = 1 + ((index * 1.73) % 2.4);
  return (
    <i
      key={index}
      className={star ? styles.star : styles.firefly}
      style={{
        width: size,
        height: size,
        left: `${(index * 61.803 + 3) % 100}%`,
        top: `${star ? (index * 13.37) % 49 : 68 + ((index * 19.31) % 32)}%`,
        animationDelay: `-${(index * 3.37) % 9}s`,
      }}
    />
  );
});

export function LoginScene({ children }: { children: ReactNode }) {
  const scene = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Only the browser knows the local time. Recheck after sleep and tab switches.
    let timer: number;
    function syncScene() {
      window.clearTimeout(timer);
      const now = new Date();
      const hour = now.getHours();
      if (scene.current)
        scene.current.dataset.loginScene = hour >= 6 && hour < 18 ? 'day' : 'night';
      timer = window.setTimeout(syncScene, 60000 - now.getSeconds() * 1000 - now.getMilliseconds());
    }
    syncScene();
    document.addEventListener('visibilitychange', syncScene);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', syncScene);
    };
  }, []);
  return (
    <div className={styles.login} data-login-scene="" ref={scene}>
      <div className={styles.sky} aria-hidden="true">
        <i className={styles.meteor} />
        <i className={styles.meteor} />
        {particles}
      </div>
      {children}
    </div>
  );
}

export const LoginRobot = memo(function LoginRobot() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bot = ref.current;
    if (!bot || !window.matchMedia) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    function follow(event: PointerEvent) {
      if (reduced.matches || frame || !bot) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const rect = bot.getBoundingClientRect();
        const x = Math.tanh((event.clientX - rect.left - rect.width / 2) / 250);
        const y = Math.tanh((event.clientY - rect.top - rect.height / 2) / 260);
        bot.style.setProperty('--dx', `${x * 7}px`);
        bot.style.setProperty('--dy', `${y * 5}px`);
        bot.style.setProperty('--tilt', `${x * 7}deg`);
      });
    }
    window.addEventListener('pointermove', follow);
    return () => {
      window.removeEventListener('pointermove', follow);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div ref={ref} className={styles.bot} aria-hidden="true">
      <div className={styles.head}>
        <div className={styles.antenna}>
          <i />
        </div>
        <div className={`${styles.ear} ${styles.left}`} />
        <div className={`${styles.ear} ${styles.right}`} />
        <div className={styles.shell}>
          <div className={styles.visor}>
            <div className={styles.face}>
              <i className={`${styles.eye} ${styles.left}`} />
              <i className={`${styles.eye} ${styles.right}`} />
              <i className={styles.smile} />
              <i className={`${styles.blush} ${styles.left}`} />
              <i className={`${styles.blush} ${styles.right}`} />
            </div>
          </div>
        </div>
      </div>
      {[styles.left, styles.right].map((side) => (
        <div className={`${styles.hand} ${side}`} key={side}>
          <i />
          <i />
          <i />
        </div>
      ))}
    </div>
  );
});
