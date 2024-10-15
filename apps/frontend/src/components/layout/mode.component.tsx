'use client';
import { useCallback, useEffect, useState } from 'react';

import { ReactComponent as Moon } from '@gitroom/frontend/assets/moon.svg';
import { ReactComponent as Sun } from '@gitroom/frontend/assets/sun.svg';

const ModeComponent = () => {
  const [mode, setMode] = useState(localStorage.getItem('mode') || 'dark');

  const changeMode = useCallback(() => {
    setMode(mode === 'dark' ? 'light' : 'dark');
    localStorage.setItem('mode', mode === 'dark' ? 'light' : 'dark');
  }, [mode]);

  useEffect(() => {
    document.body.classList.remove('dark', 'light');
    document.body.classList.add(mode);
  }, [mode]);

  return (
    <div onClick={changeMode} className="select-none">
      {mode === 'dark' ? <Moon /> : <Sun />}
    </div>
  );
};

export default ModeComponent;
