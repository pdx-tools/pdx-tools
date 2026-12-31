import React from "react";

/** EU4 has its own look. The games on an atlas plate share one. */
export type GameTheme = "eu4" | "atlas";

type GameThemeContextValue = {
  theme: GameTheme;
  container: HTMLDivElement | null;
};

const GameThemeContext = React.createContext<GameThemeContextValue | null>(null);

export const GameThemeProvider = ({
  theme,
  children,
}: {
  theme: GameTheme;
  children: React.ReactNode;
}) => {
  const [container, setContainer] = React.useState<HTMLDivElement | null>(null);

  return (
    <GameThemeContext.Provider value={{ theme, container }}>
      <div ref={setContainer} data-game-theme={theme} className="contents">
        {children}
      </div>
    </GameThemeContext.Provider>
  );
};

export const useGameTheme = () => React.useContext(GameThemeContext);

export const useGameThemeContainer = () => {
  return React.useContext(GameThemeContext)?.container ?? null;
};
