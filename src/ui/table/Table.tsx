// The game table. This file holds what's selected and what's open, and lays out the pieces.
import { useEffect, useRef, useState } from 'react';
import type { Action } from '../../engine/ai.ts';
import { getDef } from '../../engine/cards.ts';
import { answer, canCast, canPlayLand, changeByHand, waiting } from '../../engine/game.ts';
import { nameOf, sameTarget } from '../../engine/state.ts';
import type { Game, Prompt, Target } from '../../engine/types.ts';
import { usePhone } from '../phone.ts';
import type { Coaching } from '../prefs.ts';
import type { SavedGame } from '../resume.ts';
import { getCoaching, getPref, setPref } from '../prefs.ts';
import type { Setup } from '../start.ts';
import { useCloseOnBack } from '../useCloseOnBack.ts';
import { Arrows } from './Arrows.tsx';
import { CardMenu } from './CardMenu.tsx';
import { ChoiceSheet } from './ChoiceSheet.tsx';
import { GameOver } from './GameOver.tsx';
import { Hand } from './Hand.tsx';
import { mainButton } from './mainButton.ts';
import { MiddleBar } from './MiddleBar.tsx';
import { PlayerMenu } from './PlayerMenu.tsx';
import { PromptBox } from './PromptBox.tsx';
import { Seat } from './Seat.tsx';
import { SidePanel } from './SidePanel.tsx';
import type { BrowsableZone, MenuRequest, TableTools } from './TableContext.ts';
import { TableProvider } from './TableContext.ts';
import { TokenMaker } from './TokenMaker.tsx';
import type { XChoice } from './useCardActions.ts';
import { useCardActions } from './useCardActions.ts';
import type { Move, Speed } from './useGame.ts';
import { ME, useGame } from './useGame.ts';
import { useHints } from './useHints.ts';
import { useKeyboard } from './useKeyboard.ts';
import { useSelection } from './useSelection.ts';
import { useWakeLock } from './useWakeLock.ts';
import { XPicker } from './XPicker.tsx';
import type { Zoom } from './ZoomCard.tsx';
import { ZoomCard } from './ZoomCard.tsx';
import { ZoneSheet } from './ZoneSheet.tsx';

interface TableProps {
  setup: Setup;
  /** A game to pick up where it left off. */
  saved?: SavedGame;
  onBack: () => void;
  onTitle: () => void;
  onExit: () => void;
  onAgain: () => void;
}

/** Questions that fit in a small box. The rest get a window, unless they're answered on the table. */
const BOX_QUESTIONS: Prompt['kind'][] = ['respond', 'manual', 'yesno', 'mode'];

/** True when everything you could choose is a player or a permanent, so you can click it directly. */
const isAnsweredOnTable = (game: Game, prompt: Prompt | null) =>
  prompt?.kind === 'target' &&
  (prompt.options ?? []).every(({ kind, id }) => kind !== 'card' || game.cards[id].zone === 'battlefield');

export function Table({ setup, saved, onBack, onTitle, onExit, onAgain }: TableProps) {
  const phone = usePhone();
  useWakeLock(phone);
  const [coaching, setCoaching] = useState(getCoaching);
  const [speed, setSpeed] = useState(() => getPref<Speed>('speed', ['slow', 'normal', 'fast'], 'normal'));

  // ---- What's open ----
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [browsing, setBrowsing] = useState<{ player: number; zone: BrowsableZone } | null>(null);
  const [xChoice, setXChoice] = useState<XChoice | null>(null);
  const [tokensFor, setTokensFor] = useState<number | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [message, setMessage] = useMessage();
  const say = (text: string) => {
    setMessage(text);
    setMenu(null);
  };

  // ---- The game ----
  const { game, tick, record, effects, makeMove, undo, canUndo, canReplay, replay } = useGame({
    setup,
    saved,
    speed,
    // Anything half chosen may not make sense anymore.
    onChange: () => {
      selection.clear();
      hints.reset();
      setMenu(null);
      setXChoice(null);
      setZoom(null);
    },
  });
  const decisionNow = waiting(game);
  const decision = decisionNow?.player === ME ? decisionNow : null;
  const prompt = decision?.kind === 'prompt' ? game.pending : null;
  const answerOnTable = isAnsweredOnTable(game, prompt);
  const answerInBox = answerOnTable || (!!prompt && BOX_QUESTIONS.includes(prompt.kind));
  const selection = useSelection(game);
  const hints = useHints({ game, tick, coaching, isMyMove: !!decision, onError: setMessage });

  const act = (move: Move, combat?: Action) => {
    const verdict = makeMove(move, combat);
    if (!verdict.ok) return say(verdict.why);
    setMessage('');
    setPanelOpen(false);
  };
  const undoMove = () => {
    if (!canUndo) return;
    undo();
    setMessage('');
  };

  // ---- Choosing and playing cards ----
  const isOption = (target: Target) =>
    answerOnTable && !!prompt?.options?.some((option) => sameTarget(option, target));
  const toggleTarget = (target: Target) => {
    if (!prompt) return;
    const { picked, pick } = selection;
    const others = picked.filter((other) => !sameTarget(other, target));
    if (prompt.max === 1 && answerOnTable) act((game) => answer(game, { targets: [target] }));
    else if (others.length < picked.length) pick(others);
    else if (prompt.max === 1) pick([target]);
    else if (picked.length < prompt.max) pick([...picked, target]);
  };
  const isPlayable = (id: number) => {
    const sides = getDef(game.cards[id].def).layout === 'modal_dfc' ? [0, 1] : [0];
    return (
      sides.some((side) => canPlayLand(game, ME, id, side).ok || canCast(game, ME, id, side).ok) ||
      canCast(game, ME, id, 0, 0, true).ok
    );
  };
  const cardActions = useCardActions({
    game,
    phone,
    decision,
    selection,
    isOption,
    toggleTarget,
    act,
    say,
    openMenu: setMenu,
    chooseX: (choice) => {
      setMenu(null);
      setXChoice(choice);
    },
  });

  const table: TableTools = {
    game,
    phone,
    coaching,
    effects,
    decision,
    thinking: decisionNow?.player ?? game.active,
    prompt,
    answerOnTable,
    answerInBox,
    selection,
    defender: decision?.kind === 'attack' ? selection.defender : null,
    hints,
    highlighted: new Set(hints.level === 'answer' ? hints.hint?.ids : []),
    isOption,
    isPlayable,
    isOutlined: (id) => coaching !== 'off' && isPlayable(id),
    act,
    changeByHand: (change) => act((game) => changeByHand(game, change)),
    toggleTarget,
    ...cardActions,
    goBack: onBack,
    goHome: onTitle,
    say,
    openMenu: setMenu,
    showCard: (card, event) => {
      // On whichever side the pointer isn't. Phones have no pointer, so they use the card menu.
      if (!phone) setZoom({ card, side: event.clientX > innerWidth * 0.55 ? 'left' : 'right' });
    },
    enlarge: (card) => setZoom({ card, side: 'left' }),
    hideCard: () => setZoom(null),
    browse: (player, zone) => setBrowsing({ player, zone }),
    makeTokens: (player) => {
      setMenu(null);
      setTokensFor(player);
    },
  };
  const main = mainButton(table);

  const closeEverything = () => {
    setMenu(null);
    setZoom(null);
    setBrowsing(null);
    setXChoice(null);
    setTokensFor(null);
    setPanelOpen(false);
  };
  const isAnythingOpen = !!(menu || zoom || browsing || xChoice || tokensFor !== null || panelOpen);
  useCloseOnBack(isAnythingOpen, closeEverything);

  useKeyboard({
    undo: undoMove,
    hint: hints.showMore,
    confirm: main?.press,
    escape: () => {
      setMenu(null);
      setBrowsing(null);
      setXChoice(null);
      setTokensFor(null);
      selection.hold(null);
    },
  });

  // ---- Layout ----
  const root = useRef<HTMLDivElement>(null);
  const rivals = game.players.filter((player) => player.id !== ME);
  return (
    <TableProvider value={table}>
      <div
        className={`table ${game.mode} ${phone ? 'phone' : ''}`}
        ref={root}
        data-turn={game.active === ME ? 'me' : 'them'}
        onClick={() => menu && setMenu(null)}
      >
        <section className={`foes n${rivals.length}`}>
          {rivals.map((rival) => (
            <Seat key={rival.id} player={rival} />
          ))}
        </section>
        <MiddleBar
          main={main}
          canUndo={canUndo}
          undo={undoMove}
          panelOpen={panelOpen}
          setPanelOpen={setPanelOpen}
        />
        <Seat player={game.players[ME]} />
        <Hand player={game.players[ME]} />

        {phone && prompt && answerInBox && !panelOpen && (
          <div className={`pbar ${prompt.kind === 'respond' ? 'topbar' : ''}`}>
            <PromptBox prompt={prompt} />
          </div>
        )}
        {phone && panelOpen && <div className="scrim" onClick={() => setPanelOpen(false)} />}
        <SidePanel
          open={panelOpen}
          canUndo={canUndo}
          undo={undoMove}
          speed={speed}
          setSpeed={(speed) => {
            setSpeed(speed);
            setPref('speed', speed);
          }}
          setCoaching={(coaching: Coaching) => {
            setCoaching(coaching);
            setPref('coaching', coaching);
            hints.reset();
          }}
        />

        <Arrows table={root} game={game} tick={tick} attacks={selection.attacks} blocks={selection.blocks} />
        {message && (
          <div className="toast" role="alert">
            {message}
          </div>
        )}
        {zoom && !menu && <ZoomCard zoom={zoom} close={phone ? () => setZoom(null) : undefined} />}
        {phone && menu && <div className="scrim" onClick={() => setMenu(null)} />}
        {/* The key gives every click its own menu, so it starts from the first page. */}
        {menu &&
          ('card' in menu ? (
            <CardMenu key={`${menu.card} ${menu.x} ${menu.y}`} {...menu} />
          ) : (
            <PlayerMenu {...menu} />
          ))}
        {prompt && !answerInBox && <ChoiceSheet key={tick} prompt={prompt} />}
        {browsing && <ZoneSheet {...browsing} close={() => setBrowsing(null)} />}
        {xChoice && (
          <XPicker
            name={nameOf(game, xChoice.card)}
            most={xChoice.most}
            inLife={xChoice.inLife}
            choose={(x) => act(xChoice.finish(x))}
            close={() => setXChoice(null)}
          />
        )}
        {tokensFor !== null && (
          <TokenMaker
            create={(token, amount) => {
              table.changeByHand({ change: 'token', player: tokensFor, token, amount });
              setTokensFor(null);
            }}
            close={() => setTokensFor(null)}
          />
        )}
        {game.over && (
          <GameOver
            record={record}
            canReplay={canReplay}
            replay={replay}
            canUndo={canUndo}
            undo={undoMove}
            onAgain={onAgain}
            onExit={onExit}
            onTitle={onTitle}
          />
        )}
      </div>
    </TableProvider>
  );
}

const MESSAGE_TIME = 5000;

/** A short message that goes away by itself. */
function useMessage() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), MESSAGE_TIME);
    return () => clearTimeout(timer);
  }, [message]);
  return [message, setMessage] as const;
}
