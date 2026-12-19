import React from 'react';
import type {
  DeviceLockSummary,
  DeviceObservation,
  Fault,
  FaultResilienceClassification,
  LoadRedundancyTier,
  NodeKind,
  SwitchState,
  TopologyNode,
  Zone,
} from '../../../../src/domain/zeroenergy/types';

export type ScadaNodeEnergyVisual =
  | 'electrical'
  | 'fluid'
  | 'dual'
  | 'residual'
  | 'backfeed'
  | 'verified'
  | 'dead';

export interface ScadaNodeVisualProps {
  node: TopologyNode;
  observation?: DeviceObservation;
  lockSummary?: DeviceLockSummary;
  energyVisual: ScadaNodeEnergyVisual;
  selected?: boolean;
  verifiedZeroEnergy?: boolean;
  residualLatched?: boolean;
  residualPressureText?: string;
  residualFillRatio?: number;
  meterReadingText?: string;
  meterVerifiedZero?: boolean;
  feedAEnergized?: boolean;
  feedBEnergized?: boolean;
  calloutBadge?: { label: string; kind: 'isolator' | 'bleed' | 'meter' };
  resilienceStatus?: FaultResilienceClassification;
  loadSlaTier?: LoadRedundancyTier;
  whatIfStepNumber?: number;
  whatIfInteractive?: boolean;
  arrangeMode?: boolean;
  dragging?: boolean;
  onSelect?: (nodeId: string) => void;
  onNodePointerDown?: (nodeId: string, event: React.PointerEvent<SVGGElement>) => void;
}

function renderSymbolInterior(
  kind: NodeKind,
  opts: {
    position: SwitchState;
    fault: Fault;
    residualLatched: boolean;
    residualFillRatio: number;
    meterReadingText: string;
    meterVerifiedZero: boolean;
    feedAEnergized: boolean;
    feedBEnergized: boolean;
    clipId: string;
    ratedLabel?: string;
    isBackfeed?: boolean;
  },
): React.ReactNode {
  const isBreakerOpen =
    opts.position === 'OPEN' ||
    opts.position === 'LOCKED_OPEN' ||
    opts.position === 'FAILED_OPEN';
  const isValveClosed =
    opts.position === 'CLOSED' || opts.position === 'LOCKED_CLOSED';
  const isFailedOpen =
    opts.position === 'FAILED_OPEN' || opts.fault === 'STUCK_OPEN';
  const isStuckClosed = opts.fault === 'STUCK_CLOSED';

  switch (kind) {
    case 'UTILITY_FEED':
      return (
        <g>
          <line x1="-20" y1="-17" x2="20" y2="-17" className="ze-sym-stroke" strokeWidth="3" />
          <line x1="-16" y1="-12" x2="16" y2="-12" className="ze-sym-stroke" strokeWidth="2" />
          <line x1="0" y1="-12" x2="0" y2="8" className="ze-sym-stroke" />
          <polyline points="-5,2 0,9 5,2" className="ze-sym-stroke" />
          <text x="-19" y="5" className="ze-sym-text">3~</text>
          {/* Earth Ground */}
          <line x1="14" y1="3" x2="14" y2="11" className="ze-sym-stroke" />
          <line x1="8" y1="11" x2="20" y2="11" className="ze-sym-stroke" />
          <line x1="10.5" y1="14.5" x2="17.5" y2="14.5" className="ze-sym-stroke" />
          <line x1="12.5" y1="18" x2="15.5" y2="18" className="ze-sym-stroke" />
        </g>
      );

    case 'GENERATOR':
      return (
        <g>
          <rect x="-24" y="-5" width="7" height="10" rx="1.5" className="ze-sym-fill-chassis ze-sym-stroke" />
          <circle cx="2" cy="0" r="17" className="ze-sym-fill-chassis ze-sym-stroke" />
          <text x="2" y="4" textAnchor="middle" className="ze-sym-text">G~</text>
        </g>
      );

    case 'UPS':
      return (
        <g>
          <polygon
            points="-22,-15 16,-15 22,-9 22,15 -16,15 -22,9"
            className="ze-sym-fill-chassis ze-sym-stroke"
          />
          <line x1="-19" y1="13" x2="19" y2="-13" className="ze-sym-stroke" />
          <text x="-15" y="-3" className="ze-sym-text">AC~</text>
          {/* Battery plates */}
          <line x1="4" y1="5" x2="4" y2="12" className="ze-sym-stroke" strokeWidth="2.4" />
          <line x1="8" y1="6.8" x2="8" y2="10.2" className="ze-sym-stroke" />
          <line x1="12" y1="5" x2="12" y2="12" className="ze-sym-stroke" strokeWidth="2.4" />
          <rect x="3" y="-13" width="16" height="8" rx="2" className="ze-sym-fill-elec" />
          <text
            x="11"
            y="-7"
            textAnchor="middle"
            fill="var(--ze-text-inverse)"
            fontSize="6.5"
            fontWeight="800"
            fontFamily="var(--ze-font-mono)"
          >
            INV
          </text>
        </g>
      );

    case 'TRANSFORMER': {
      const ratioLabel = opts.ratedLabel ? opts.ratedLabel.slice(0, 11) : undefined;
      return (
        <g>
          <path
            d="M -12,-17 A 4.5,4.5 0 0,1 -12,-8 A 4.5,4.5 0 0,1 -12,1 A 4.5,4.5 0 0,1 -12,10"
            className="ze-sym-stroke"
          />
          <line x1="-2.2" y1="-18" x2="-2.2" y2="11" className="ze-sym-stroke" />
          <line x1="2.2" y1="-18" x2="2.2" y2="11" className="ze-sym-stroke" />
          <path
            d="M 12,-17 A 4.5,4.5 0 0,0 12,-8 A 4.5,4.5 0 0,0 12,1 A 4.5,4.5 0 0,0 12,10"
            className="ze-sym-stroke"
          />
          {opts.isBackfeed && (
            <g className="ze-xfmr-backfeed-indicator">
              <line x1="18" y1="-4" x2="-18" y2="-4" stroke="var(--ze-hazard)" strokeWidth="2.4" />
              <polyline
                points="-13,-9 -19,-4 -13,1"
                fill="none"
                stroke="var(--ze-hazard)"
                strokeWidth="2.4"
              />
            </g>
          )}
          <text
            x="0"
            y="20"
            textAnchor="middle"
            className={opts.isBackfeed ? 'ze-sym-text-hazard' : 'ze-sym-text'}
          >
            {opts.isBackfeed ? 'STEP-UP!' : ratioLabel ?? 'XFMR'}
          </text>
        </g>
      );
    }

    case 'BUS':
      return (
        <g>
          <rect x="-24" y="-5" width="48" height="10" rx="2" className="ze-sym-fill-chassis ze-sym-stroke" strokeWidth="2.5" />
          <line x1="-15" y1="-14" x2="-15" y2="-5" className="ze-sym-stroke" />
          <line x1="0" y1="-14" x2="0" y2="-5" className="ze-sym-stroke" />
          <line x1="15" y1="-14" x2="15" y2="-5" className="ze-sym-stroke" />
          <line x1="-10" y1="5" x2="-10" y2="14" className="ze-sym-stroke" />
          <line x1="10" y1="5" x2="10" y2="14" className="ze-sym-stroke" />
        </g>
      );

    case 'BREAKER':
      return (
        <g>
          {/* Arc chute */}
          <rect x="-10" y="-19" width="20" height="6" rx="1.5" className="ze-sym-fill-chassis ze-sym-stroke" />
          <line x1="-4" y1="-19" x2="-4" y2="-13" className="ze-sym-stroke" />
          <line x1="4" y1="-19" x2="4" y2="-13" className="ze-sym-stroke" />
          {/* Fixed terminals */}
          <line x1="-24" y1="2" x2="-13" y2="2" className="ze-sym-stroke" />
          <line x1="13" y1="2" x2="24" y2="2" className="ze-sym-stroke" />
          <circle cx="-13" cy="2" r="3" className="ze-sym-fill-chassis ze-sym-stroke" />
          <circle cx="13" cy="2" r="3" className="ze-sym-fill-chassis ze-sym-stroke" />
          {/* Hinged contact blade (-32 deg open air-gap when OPEN/LOCKED_OPEN) */}
          <g transform={isBreakerOpen && !isStuckClosed ? 'rotate(-32 -13 2)' : 'rotate(0 -13 2)'}>
            <line x1="-10" y1="2" x2="11" y2="2" className="ze-sym-stroke" strokeWidth="3" />
          </g>
          {isStuckClosed && (
            <g>
              <line x1="-5" y1="-4" x2="5" y2="8" stroke="var(--ze-hazard)" strokeWidth="2.5" />
              <line x1="5" y1="-4" x2="-5" y2="8" stroke="var(--ze-hazard)" strokeWidth="2.5" />
              <text x="0" y="18" textAnchor="middle" className="ze-sym-text-hazard">STUCK</text>
            </g>
          )}
          {!isStuckClosed && (
            <text x="0" y="18" textAnchor="middle" className="ze-sym-text">
              {isBreakerOpen ? 'OPEN' : 'CLOSED'}
            </text>
          )}
        </g>
      );

    case 'DISCONNECT':
      return (
        <g>
          <line x1="-24" y1="3" x2="-13" y2="3" className="ze-sym-stroke" />
          <line x1="13" y1="3" x2="24" y2="3" className="ze-sym-stroke" />
          <circle cx="-13" cy="3" r="2.8" className="ze-sym-fill-chassis ze-sym-stroke" />
          {/* Receptor jaw fork */}
          <polyline points="11,-2 14,3 11,8" className="ze-sym-stroke" />
          <g transform={isBreakerOpen ? 'rotate(-32 -13 3)' : 'rotate(0 -13 3)'}>
            <line x1="-10.5" y1="3" x2="12" y2="3" className="ze-sym-stroke" strokeWidth="2.8" />
          </g>
          <text x="0" y="18" textAnchor="middle" className="ze-sym-text">
            {isBreakerOpen ? 'AIR-GAP' : 'CLOSED'}
          </text>
        </g>
      );

    case 'TIE_BREAKER':
      return (
        <g>
          {/* Draw-out racking chevrons « » */}
          <polyline points="-22,-5 -26,0 -22,5" className="ze-sym-stroke" />
          <polyline points="-18,-5 -22,0 -18,5" className="ze-sym-stroke" />
          <polyline points="22,-5 26,0 22,5" className="ze-sym-stroke" />
          <polyline points="18,-5 22,0 18,5" className="ze-sym-stroke" />
          <circle cx="-11" cy="2" r="3" className="ze-sym-fill-chassis ze-sym-stroke" />
          <circle cx="11" cy="2" r="3" className="ze-sym-fill-chassis ze-sym-stroke" />
          <g transform={isBreakerOpen && !isStuckClosed ? 'rotate(-32 -11 2)' : 'rotate(0 -11 2)'}>
            <line x1="-8" y1="2" x2="9" y2="2" className="ze-sym-stroke" strokeWidth="3.2" />
          </g>
          {isStuckClosed ? (
            <text x="0" y="18" textAnchor="middle" className="ze-sym-text-hazard">WELDED!</text>
          ) : (
            <text x="0" y="18" textAnchor="middle" className="ze-sym-text">
              {isBreakerOpen ? 'TIE OPEN' : 'TIE CLSD'}
            </text>
          )}
        </g>
      );

    case 'PDU':
      return (
        <g>
          <rect x="-20" y="-16" width="40" height="32" rx="4" className="ze-sym-fill-chassis ze-sym-stroke" />
          <line x1="-14" y1="-7" x2="14" y2="-7" className="ze-sym-stroke" strokeWidth="2.6" />
          <line x1="-10" y1="-7" x2="-10" y2="9" className="ze-sym-stroke" />
          <line x1="0" y1="-7" x2="0" y2="9" className="ze-sym-stroke" />
          <line x1="10" y1="-7" x2="10" y2="9" className="ze-sym-stroke" />
          <circle cx="-10" cy="9" r="2" className="ze-sym-fill-elec" />
          <circle cx="0" cy="9" r="2" className="ze-sym-fill-elec" />
          <circle cx="10" cy="9" r="2" className="ze-sym-fill-elec" />
        </g>
      );

    case 'RACK_LOAD':
      return (
        <g>
          <rect x="-22" y="-18" width="44" height="36" rx="4" className="ze-sym-fill-chassis ze-sym-stroke" />
          <line x1="0" y1="-18" x2="0" y2="18" className="ze-sym-stroke" />
          {/* Independent Feed A vs Feed B indicators */}
          <rect
            x="-19"
            y="-14"
            width="16"
            height="14"
            rx="2"
            className={opts.feedAEnergized ? 'ze-sym-fill-elec' : 'ze-sym-fill-dead'}
          />
          <rect
            x="3"
            y="-14"
            width="16"
            height="14"
            rx="2"
            className={opts.feedBEnergized ? 'ze-sym-fill-verified' : 'ze-sym-fill-dead'}
          />
          <text
            x="-11"
            y="-4"
            textAnchor="middle"
            className="ze-rack-feed-text"
            data-energized={opts.feedAEnergized ? 'true' : 'false'}
            fill={opts.feedAEnergized ? 'var(--ze-text-inverse)' : 'var(--ze-text)'}
            fontSize="8"
            fontWeight="800"
            fontFamily="var(--ze-font-mono)"
          >
            A
          </text>
          <text
            x="11"
            y="-4"
            textAnchor="middle"
            className="ze-rack-feed-text"
            data-energized={opts.feedBEnergized ? 'true' : 'false'}
            fill={opts.feedBEnergized ? 'var(--ze-text-inverse)' : 'var(--ze-text)'}
            fontSize="8"
            fontWeight="800"
            fontFamily="var(--ze-font-mono)"
          >
            B
          </text>
          <text x="-11" y="11" textAnchor="middle" className="ze-sym-text">
            {opts.feedAEnergized ? 'ON' : 'OFF'}
          </text>
          <text x="11" y="11" textAnchor="middle" className="ze-sym-text">
            {opts.feedBEnergized ? 'ON' : 'OFF'}
          </text>
        </g>
      );

    case 'CHILLER':
      return (
        <g>
          <rect x="-21" y="-15" width="42" height="30" rx="4" className="ze-sym-fill-chassis ze-sym-stroke" />
          <polyline
            points="-15,6 -9,-8 -3,6 3,-8 9,6 15,-8"
            className="ze-sym-stroke"
          />
        </g>
      );

    case 'CDU':
      return (
        <g>
          <rect x="-21" y="-15" width="42" height="30" rx="4" className="ze-sym-fill-chassis ze-sym-stroke" />
          <line x1="0" y1="-15" x2="0" y2="15" className="ze-sym-stroke" strokeDasharray="3 2" />
          <path d="M -14,-8 C -6,-8 -6,0 -14,0 C -6,0 -6,8 -14,8" className="ze-sym-stroke" />
          <path d="M 14,-8 C 6,-8 6,0 14,0 C 6,0 6,8 14,8" className="ze-sym-stroke" />
        </g>
      );

    case 'PUMP':
      return (
        <g>
          {/* Base legs */}
          <polyline points="-11,12 -16,20 16,20 11,12" className="ze-sym-stroke" />
          {/* Tangential discharge nozzle */}
          <rect x="4" y="-18" width="16" height="7" rx="1" className="ze-sym-fill-chassis ze-sym-stroke" />
          {/* Volute casing */}
          <circle cx="0" cy="0" r="15" className="ze-sym-fill-chassis ze-sym-stroke" />
          <circle cx="0" cy="0" r="5" className="ze-sym-stroke" />
          <line x1="-4" y1="-4" x2="9" y2="-9" className="ze-sym-stroke" />
          <line x1="-4" y1="4" x2="9" y2="9" className="ze-sym-stroke" />
        </g>
      );

    case 'VALVE':
      return (
        <g>
          <line x1="0" y1="0" x2="0" y2="-16" className="ze-sym-stroke" />
          <line x1="-8" y1="-16" x2="8" y2="-16" className="ze-sym-stroke" strokeWidth="2.6" />
          <polygon
            points="-17,-10 0,0 -17,10"
            className={isValveClosed ? 'ze-sym-fill-chassis ze-sym-stroke' : 'ze-sym-fill-fluid ze-sym-stroke'}
          />
          <polygon
            points="17,-10 0,0 17,10"
            className={isValveClosed ? 'ze-sym-fill-chassis ze-sym-stroke' : 'ze-sym-fill-fluid ze-sym-stroke'}
          />
          {isValveClosed && !isFailedOpen && (
            <line x1="0" y1="-12" x2="0" y2="12" className="ze-sym-stroke" strokeWidth="3.5" />
          )}
          {isFailedOpen && (
            <g>
              <polyline points="-6,-5 0,-11 6,-5" stroke="var(--ze-hazard)" strokeWidth="2.5" fill="none" />
              <text x="0" y="20" textAnchor="middle" className="ze-sym-text-hazard">FAIL OPEN</text>
            </g>
          )}
        </g>
      );

    case 'BYPASS_VALVE':
      return (
        <g>
          <path d="M -22,10 L -22,-8 L 22,-8 L 22,10" className="ze-sym-stroke" strokeDasharray="3 2" />
          <polygon
            points="-13,-14 0,-8 -13,-2"
            className={isFailedOpen ? 'ze-sym-fill-hazard ze-sym-stroke' : 'ze-sym-fill-chassis ze-sym-stroke'}
          />
          <polygon
            points="13,-14 0,-8 13,-2"
            className={isFailedOpen ? 'ze-sym-fill-hazard ze-sym-stroke' : 'ze-sym-fill-chassis ze-sym-stroke'}
          />
          {isFailedOpen ? (
            <g>
              <polyline points="-7,4 0,10 7,4" stroke="var(--ze-hazard)" strokeWidth="2.6" fill="none" />
              <polyline points="-7,9 0,15 7,9" stroke="var(--ze-hazard)" strokeWidth="2.6" fill="none" />
              <text x="0" y="23" textAnchor="middle" className="ze-sym-text-hazard">FAILED OPEN!</text>
            </g>
          ) : (
            <text x="0" y="17" textAnchor="middle" className="ze-sym-text">BYPASS</text>
          )}
        </g>
      );

    case 'CHECK_VALVE':
      return (
        <g>
          <polygon points="-14,-11 7,0 -14,11" className="ze-sym-fill-chassis ze-sym-stroke" />
          <line x1="9" y1="-12" x2="9" y2="12" className="ze-sym-stroke" strokeWidth="2.8" />
          <circle cx="3.5" cy="-5" r="3.2" className="ze-sym-fill-fluid ze-sym-stroke" />
          <line x1="-18" y1="16" x2="12" y2="16" className="ze-sym-stroke" />
          <polyline points="7,13 13,16 7,19" className="ze-sym-stroke" />
        </g>
      );

    case 'BLEED_VALVE': {
      const vented = !opts.residualLatched && isBreakerOpen;
      return (
        <g>
          <line x1="-18" y1="-6" x2="10" y2="-6" className="ze-sym-stroke" />
          {/* Angled mini bowtie */}
          <polygon
            points="-5,-13 4,-6 -5,1"
            className={vented ? 'ze-sym-fill-verified ze-sym-stroke' : 'ze-sym-fill-residual ze-sym-stroke'}
          />
          <polygon
            points="13,-13 4,-6 13,1"
            className={vented ? 'ze-sym-fill-verified ze-sym-stroke' : 'ze-sym-fill-residual ze-sym-stroke'}
          />
          <line x1="4" y1="-6" x2="4" y2="10" className="ze-sym-stroke" />
          {/* Atmospheric drain sump cup */}
          <path d="M -8,9 L -5,17 L 13,17 L 16,9" className="ze-sym-stroke" />
          {vented ? (
            <text x="0" y="26" textAnchor="middle" className="ze-sym-text-verified">VENTED ✓</text>
          ) : (
            <text x="0" y="26" textAnchor="middle" className="ze-sym-text">
              {isBreakerOpen ? 'BLEEDING' : 'CLOSED'}
            </text>
          )}
        </g>
      );
    }

    case 'ACCUMULATOR': {
      const ratio = Math.max(0, Math.min(1, opts.residualFillRatio));
      const maxH = 34;
      const fillH = Math.round(maxH * ratio);
      const fillY = 17 - fillH;
      return (
        <g>
          {opts.residualLatched && (
            <rect x="-16" y="-22" width="32" height="44" rx="15" className="ze-residual-halo" />
          )}
          <defs>
            <clipPath id={opts.clipId}>
              <rect x="-11" y="-17" width="22" height="34" rx="10" />
            </clipPath>
          </defs>
          <rect x="-12" y="-18" width="24" height="36" rx="11" className="ze-sym-fill-chassis ze-sym-stroke" />
          {fillH > 0 && (
            <rect
              x="-11"
              y={fillY}
              width="22"
              height={fillH}
              clipPath={`url(#${opts.clipId})`}
              className="ze-sym-fill-residual"
            />
          )}
          <line x1="-11" y1="-2" x2="11" y2="-2" className="ze-sym-stroke" strokeDasharray="2 2" />
        </g>
      );
    }

    case 'METER_POINT':
      return (
        <g>
          <circle cx="0" cy="-3" r="13" className="ze-sym-fill-chassis ze-sym-stroke" />
          <line x1="-4" y1="-3" x2="6" y2="-9" className="ze-sym-stroke" />
          <circle cx="0" cy="-3" r="2" className="ze-sym-fill-elec" />
          <rect
            x="-26"
            y="12"
            width="52"
            height="13"
            rx="3"
            className="ze-nameplate-bg"
          />
          <text
            x="0"
            y="21.5"
            textAnchor="middle"
            className={opts.meterVerifiedZero ? 'ze-sym-text-verified' : 'ze-sym-text'}
          >
            {opts.meterReadingText}
          </text>
        </g>
      );

    case 'EQUIPMENT':
    default:
      return (
        <g>
          <rect x="-18" y="-14" width="36" height="28" rx="4" className="ze-sym-fill-chassis ze-sym-stroke" />
          <line x1="-10" y1="0" x2="10" y2="0" className="ze-sym-stroke" />
          <line x1="0" y1="-8" x2="0" y2="8" className="ze-sym-stroke" />
        </g>
      );
  }
}

export function PadlockHaspBadge({
  lockSummary,
}: {
  lockSummary: DeviceLockSummary;
}): React.ReactElement | null {
  if (!lockSummary || lockSummary.lockCount <= 0) return null;
  const permitLine = `Permits: ${lockSummary.activeIssueKeys.join(', ') || 'Bound'}`;
  const holders = lockSummary.activePersonalLocks.map((l) => `${l.holderDisplayName} (${l.serial})`);

  return (
    <g className="ze-hasp-trigger" tabIndex={0} transform="translate(15 -26)">
      <rect x="0" y="0" width="31" height="17" rx="4" className="ze-hasp-badge-bg" />
      {/* Vector padlock glyph */}
      <path
        d="M 5.5,7.5 V 5.5 A 2.5,2.5 0 0,1 10.5,5.5 V 7.5"
        fill="none"
        stroke="var(--ze-rovo)"
        strokeWidth="1.5"
      />
      <rect x="4" y="7.5" width="8" height="6" rx="1.2" fill="var(--ze-rovo)" />
      <text x="20.5" y="11.8" textAnchor="middle" className="ze-hasp-badge-text">
        {lockSummary.lockCount}
      </text>

      {/* Hover / Focus Lockbox Popover */}
      <g className="ze-hasp-popover" transform="translate(-145 -56)">
        <rect
          x="0"
          y="0"
          width="195"
          height={28 + holders.length * 12}
          rx="5"
          className="ze-hasp-popover-box"
        />
        <text x="8" y="13" className="ze-hasp-popover-title">
          GROUP LOCKBOX ({lockSummary.lockCount} LOCKS)
        </text>
        <text x="8" y="24" className="ze-hasp-popover-line">
          {permitLine.slice(0, 34)}
        </text>
        {holders.map((h, idx) => (
          <text key={h} x="8" y={36 + idx * 12} className="ze-hasp-popover-line">
            {h.slice(0, 34)}
          </text>
        ))}
      </g>
    </g>
  );
}

export function ZoneBoundaryFrame({
  zone,
  hasSimopsCollision,
}: {
  zone: Zone;
  hasSimopsCollision: boolean;
}): React.ReactElement {
  const { x, y, width, height } = zone.bounds;
  const corners: Array<[number, number]> = [
    [x, y],
    [x + width, y],
    [x, y + height],
    [x + width, y + height],
  ];

  return (
    <g className="ze-zone-layer">
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        rx="6"
        className="ze-zone-rect"
        data-collision={hasSimopsCollision ? 'true' : 'false'}
      />
      {hasSimopsCollision && (
        <rect
          x={x}
          y={y}
          width={width}
          height={height}
          rx="6"
          className="ze-zone-hatch"
        />
      )}
      {corners.map(([cx, cy], idx) => (
        <g key={`${zone.id}-fid-${idx}`} className="ze-zone-fiducial">
          <line x1={cx - 6} y1={cy} x2={cx + 6} y2={cy} />
          <line x1={cx} y1={cy - 6} x2={cx} y2={cy + 6} />
        </g>
      ))}
      <text
        x={x + 12}
        y={y + 16}
        className="ze-zone-title"
        data-collision={hasSimopsCollision ? 'true' : 'false'}
      >
        {zone.label}
      </text>
      {hasSimopsCollision && (
        <text
          x={x + 12}
          y={y + 29}
          className="ze-zone-title"
          data-collision="true"
        >
          [SIMOPS COLLISION]
        </text>
      )}
    </g>
  );
}

export function ScadaNodeGlyph({
  node,
  observation,
  lockSummary,
  energyVisual,
  selected = false,
  verifiedZeroEnergy = false,
  residualLatched = false,
  residualPressureText,
  residualFillRatio = 0,
  meterReadingText = 'PENDING',
  meterVerifiedZero = false,
  feedAEnergized = false,
  feedBEnergized = false,
  calloutBadge,
  resilienceStatus,
  loadSlaTier,
  whatIfStepNumber,
  whatIfInteractive = false,
  arrangeMode = false,
  dragging = false,
  onSelect,
  onNodePointerDown,
}: ScadaNodeVisualProps): React.ReactElement {
  const position: SwitchState =
    observation?.position ??
    (node.device ? node.device.isolationPosition : 'CLOSED');
  const fault: Fault = observation?.fault ?? 'NONE';

  const statusTag = verifiedZeroEnergy
    ? '0.0 VERIFIED ✓'
    : residualPressureText
      ? residualPressureText
      : node.ratedLabel ?? node.kind;

  const isControlCircuitTrap = Boolean(
    node.device &&
      !node.device.approvedIsolationDevice &&
      node.kind !== 'CHECK_VALVE' &&
      node.kind !== 'BLEED_VALVE',
  );

  const slaBadgeMeta =
    loadSlaTier === '2N_FULL'
      ? {
          label: '2N FULL',
          fill: 'var(--ze-verified-bg)',
          stroke: 'var(--ze-verified)',
          textFill: 'var(--ze-verified)',
        }
      : loadSlaTier === 'N_DEGRADED'
        ? {
            label: 'N DEGRADED',
            fill: 'var(--ze-residual-bg)',
            stroke: 'var(--ze-residual-stroke)',
            textFill: 'var(--ze-residual)',
          }
        : loadSlaTier === '0N_BLACKOUT'
          ? {
              label: '0N BLACKOUT',
              fill: 'var(--ze-hazard-bg)',
              stroke: 'var(--ze-hazard)',
              textFill: 'var(--ze-hazard)',
            }
          : null;

  return (
    <g
      className="ze-node-group"
      transform={`translate(${node.layout.x} ${node.layout.y})`}
      data-node-id={node.id}
      data-kind={node.kind}
      data-energy={verifiedZeroEnergy ? 'verified' : energyVisual}
      data-selected={selected ? 'true' : 'false'}
      data-locked={lockSummary && lockSummary.lockCount > 0 ? 'true' : 'false'}
      data-resilience={resilienceStatus}
      data-whatif-interactive={whatIfInteractive && node.device ? 'true' : undefined}
      data-arrange-mode={arrangeMode ? 'true' : undefined}
      data-dragging={dragging ? 'true' : undefined}
      onPointerDown={(e) => {
        if (onNodePointerDown) {
          onNodePointerDown(node.id, e);
        }
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect?.(node.id);
      }}
    >
      {/* 64x64 local frame hit area */}
      <rect x="-32" y="-32" width="64" height="64" rx="9" className="ze-node-hit" />

      {/* N-1 Fault Resilience Heatmap Halo */}
      {resilienceStatus === 'SINGLE_POINT_SAFETY_BREACH' && (
        <rect
          x="-37"
          y="-35"
          width="74"
          height="66"
          rx="12"
          className="ze-resilience-halo"
          data-classification="SINGLE_POINT_SAFETY_BREACH"
          fill="none"
          stroke="var(--ze-hazard)"
          strokeWidth="3"
          strokeDasharray="6 3"
        />
      )}
      {(resilienceStatus === 'SPOF_LOAD_BLACKOUT' ||
        resilienceStatus === 'DEGRADED_REDUNDANCY') && (
        <rect
          x="-37"
          y="-35"
          width="74"
          height="66"
          rx="12"
          className="ze-resilience-halo"
          data-classification={resilienceStatus}
          fill="none"
          stroke="var(--ze-residual-stroke)"
          strokeWidth="2.5"
          strokeDasharray="5 3"
        />
      )}
      {resilienceStatus === 'DEFENSE_IN_DEPTH_OK' && (
        <rect
          x="-35"
          y="-33"
          width="70"
          height="62"
          rx="11"
          className="ze-resilience-halo"
          data-classification="DEFENSE_IN_DEPTH_OK"
          fill="none"
          stroke="var(--ze-verified)"
          strokeWidth="1.8"
        />
      )}

      {/* Outer verified double-ring */}
      {verifiedZeroEnergy && (
        <rect x="-33" y="-31" width="66" height="58" rx="10" className="ze-node-verified-ring" />
      )}

      {/* Selected ring */}
      {selected && (
        <rect x="-35" y="-33" width="70" height="62" rx="11" className="ze-node-selected-ring" />
      )}

      {/* Main 64x64 CAD chassis */}
      <rect x="-29" y="-27" width="58" height="50" rx="8" className="ze-node-frame" />

      {/* N / S / E / W Port Anchors */}
      <circle cx="0" cy="-27" r="2" fill="var(--ze-border-bold)" />
      <circle cx="0" cy="23" r="2" fill="var(--ze-border-bold)" />
      <circle cx="-29" cy="-2" r="2" fill="var(--ze-border-bold)" />
      <circle cx="29" cy="-2" r="2" fill="var(--ze-border-bold)" />

      {/* IEEE 315 / ISA-5.1 Interior Symbol */}
      {renderSymbolInterior(node.kind, {
        position,
        fault,
        residualLatched,
        residualFillRatio,
        meterReadingText,
        meterVerifiedZero,
        feedAEnergized,
        feedBEnergized,
        clipId: `ze-acc-clip-${node.id}`,
        ratedLabel: node.ratedLabel,
        isBackfeed: energyVisual === 'backfeed',
      })}

      {/* Bottom Monospace Equipment Nameplate */}
      {node.kind !== 'METER_POINT' ? (
        <g transform="translate(0 28)">
          <rect x="-38" y="0" width="76" height="23" rx="4" className="ze-nameplate-bg" />
          <text x="0" y="10.5" className="ze-nameplate-text">
            {node.id}
          </text>
          <text x="0" y="19.5" className="ze-nameplate-sub">
            {statusTag.slice(0, 15)}
          </text>
        </g>
      ) : (
        <g transform="translate(0 28)">
          <text x="0" y="9" className="ze-nameplate-text">
            {node.id}
          </text>
        </g>
      )}

      {/* Tier III/IV Load Redundancy SLA Pill (2N FULL / N DEGRADED / 0N BLACKOUT) */}
      {slaBadgeMeta && (
        <g
          transform="translate(0 53)"
          className="ze-load-sla-pill"
          data-tier={loadSlaTier}
          data-testid={`load-sla-${node.id}`}
        >
          <rect
            x="-36"
            y="0"
            width="72"
            height="14"
            rx="3.5"
            fill={slaBadgeMeta.fill}
            stroke={slaBadgeMeta.stroke}
            strokeWidth="1.2"
          />
          <text
            x="0"
            y="10"
            textAnchor="middle"
            fill={slaBadgeMeta.textFill}
            fontFamily="var(--ze-font-mono)"
            fontSize="7.8"
            fontWeight="800"
          >
            {slaBadgeMeta.label}
          </text>
        </g>
      )}

      {/* Unapproved Control-Circuit Trap Badge (OSHA 1910.147(b) Non-Isolating Device) */}
      {isControlCircuitTrap && !slaBadgeMeta && (
        <g
          transform="translate(0 53)"
          className="ze-non-isolating-badge"
          data-testid={`non-isolating-badge-${node.id}`}
        >
          <title>Non-isolating control circuit — rejected by OSHA 1910.147(b) Min-Cut</title>
          <rect
            x="-38"
            y="0"
            width="76"
            height="14"
            rx="3.5"
            fill="var(--ze-residual-bg)"
            stroke="var(--ze-residual-stroke)"
            strokeWidth="1.3"
          />
          <text
            x="0"
            y="10"
            textAnchor="middle"
            fill="var(--ze-residual)"
            fontFamily="var(--ze-font-mono)"
            fontSize="7.5"
            fontWeight="800"
          >
            CTRL ONLY
          </text>
        </g>
      )}

      {/* N-1 Fault Resilience Classification Tag */}
      {resilienceStatus === 'SINGLE_POINT_SAFETY_BREACH' && (
        <g
          transform="translate(0 -42)"
          className="ze-resilience-tag"
          data-classification="SINGLE_POINT_SAFETY_BREACH"
          data-testid={`resilience-tag-${node.id}`}
        >
          <rect
            x="-18"
            y="0"
            width="36"
            height="14"
            rx="3.5"
            fill="var(--ze-hazard)"
            stroke="var(--ze-bg-panel)"
            strokeWidth="1.2"
          />
          <text
            x="0"
            y="10"
            textAnchor="middle"
            fill="var(--ze-text-inverse)"
            fontFamily="var(--ze-font-mono)"
            fontSize="8.5"
            fontWeight="800"
          >
            N-1!
          </text>
        </g>
      )}
      {(resilienceStatus === 'SPOF_LOAD_BLACKOUT' ||
        resilienceStatus === 'DEGRADED_REDUNDANCY') && (
        <g
          transform="translate(0 -42)"
          className="ze-resilience-tag"
          data-classification={resilienceStatus}
          data-testid={`resilience-tag-${node.id}`}
        >
          <rect
            x="-20"
            y="0"
            width="40"
            height="14"
            rx="3.5"
            fill="var(--ze-residual-bg)"
            stroke="var(--ze-residual-stroke)"
            strokeWidth="1.3"
          />
          <text
            x="0"
            y="10"
            textAnchor="middle"
            fill="var(--ze-residual)"
            fontFamily="var(--ze-font-mono)"
            fontSize="8"
            fontWeight="800"
          >
            {resilienceStatus === 'SPOF_LOAD_BLACKOUT' ? 'SPOF' : '2N→N'}
          </text>
        </g>
      )}
      {resilienceStatus === 'DEFENSE_IN_DEPTH_OK' && (
        <g
          transform="translate(0 -42)"
          className="ze-resilience-tag"
          data-classification="DEFENSE_IN_DEPTH_OK"
          data-testid={`resilience-tag-${node.id}`}
        >
          <rect
            x="-20"
            y="0"
            width="40"
            height="14"
            rx="3.5"
            fill="var(--ze-verified-bg)"
            stroke="var(--ze-verified)"
            strokeWidth="1.2"
          />
          <text
            x="0"
            y="10"
            textAnchor="middle"
            fill="var(--ze-verified)"
            fontFamily="var(--ze-font-mono)"
            fontSize="8"
            fontWeight="800"
          >
            N-1 ✓
          </text>
        </g>
      )}

      {/* What-If Queued Multi-Step Switch Pill */}
      {whatIfStepNumber !== undefined && whatIfStepNumber > 0 && (
        <g
          transform={calloutBadge ? 'translate(-40 -46)' : 'translate(-35 -31)'}
          className="ze-whatif-step-pill"
          data-testid={`whatif-step-${node.id}`}
        >
          <rect
            x="0"
            y="0"
            width="38"
            height="15"
            rx="3.5"
            fill="var(--ze-brand)"
            stroke="var(--ze-bg-panel)"
            strokeWidth="1.3"
          />
          <text
            x="19"
            y="10.5"
            textAnchor="middle"
            fill="var(--ze-text-inverse)"
            fontFamily="var(--ze-font-mono)"
            fontSize="8"
            fontWeight="800"
          >
            STEP {whatIfStepNumber}
          </text>
        </g>
      )}

      {/* Min-Cut Callout Pill ([L1..L4], [B1], [M1..M2]) */}
      {calloutBadge && (
        <g transform="translate(-31 -30)">
          <rect
            x="0"
            y="0"
            width="24"
            height="15"
            rx="3.5"
            className="ze-callout-pill"
            data-kind={calloutBadge.kind}
          />
          <text x="12" y="7.5" className="ze-callout-text">
            {calloutBadge.label}
          </text>
        </g>
      )}

      {/* Top-Right Group Lockbox Padlock Hasp */}
      {lockSummary && <PadlockHaspBadge lockSummary={lockSummary} />}
    </g>
  );
}

export function ScadaSymbolPreview({
  kind,
  position = 'OPEN',
}: {
  kind: NodeKind;
  position?: SwitchState;
}): React.ReactElement {
  return (
    <svg viewBox="-32 -32 64 64" width="38" height="38" aria-label={kind}>
      <rect x="-29" y="-27" width="58" height="54" rx="8" className="ze-node-frame" />
      {renderSymbolInterior(kind, {
        position,
        fault: 'NONE',
        residualLatched: kind === 'ACCUMULATOR',
        residualFillRatio: 0.72,
        meterReadingText: '0.0 V ✓',
        meterVerifiedZero: true,
        feedAEnergized: true,
        feedBEnergized: true,
        clipId: `ze-preview-clip-${kind}`,
      })}
    </svg>
  );
}
