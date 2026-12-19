import type { LayoutCoord, Topology, PresetId } from '../../../../src/domain/zeroenergy/types';

// Original fixture centers allow existing operator edits to survive the new drawing.
const sheets: Record<PresetId, {
  centers: Record<string, [number, number, number, number]>;
  // New left/right edges followed by the original fixture x and width.
  zones: Record<string, [number, number, number, number]>;
}> = {
  'hall-4': {
    centers: {
      'UA': [60, 70, 55, 120],
      'UPS-A': [160, 70, 170, 120],
      'QA': [270, 70, 285, 120],
      'BA': [380, 170, 400, 120],
      'PDA': [510, 70, 515, 120],
      'UB': [60, 590, 55, 500],
      'UPS-B': [160, 590, 170, 500],
      'QB': [270, 590, 285, 500],
      'BB': [380, 590, 400, 500],
      'PDB': [510, 590, 515, 500],
      'TB-1': [270, 270, 285, 315],
      'MA': [450, 170, 400, 270],
      'MD': [510, 170, 515, 270],
      'CH4': [650, 150, 650, 100],
      'ME': [800, 150, 800, 100],
      'CDU4': [950, 150, 950, 100],
      'VS': [650, 330, 650, 300],
      'P-201': [800, 330, 800, 300],
      'VR': [950, 330, 950, 300],
      'MG': [650, 480, 650, 430],
      'A4': [800, 480, 800, 430],
      'BV4': [890, 480, 800, 545],
      'DRAIN4': [980, 480, 950, 545],
      'R4': [1120, 330, 1105, 315],
    },
    zones: {'Z-SWGR': [0, 560, 0, 580],'Z-COOL': [580, 1020, 590, 430],'Z-POD': [1040, 1200, 1030, 150]},
  },
  'process-200': {
    centers: {
      'U': [100, 80, 110, 100],
      'Q1': [100, 200, 110, 220],
      'D1': [100, 320, 110, 340],
      'ME': [100, 480, 110, 490],
      'BS': [290, 90, 310, 90],
      'AS': [420, 90, 475, 90],
      'S': [600, 90, 630, 90],
      'VS': [510, 180, 475, 190],
      'VSR': [700, 180, 785, 190],
      'MS': [290, 220, 310, 220],
      'P1': [600, 320, 630, 320],
      'CV': [790, 320, 785, 285],
      'VO': [950, 320, 945, 285],
      'MH': [420, 430, 310, 425],
      'VI': [790, 460, 785, 445],
      'V0': [950, 460, 945, 445],
      'BH': [290, 550, 310, 550],
      'AH': [420, 550, 475, 550],
      'BY': [790, 550, 785, 550],
      'H': [1120, 320, 1105, 325],
    },
    zones: {'Z-MCC': [0, 200, 0, 230],'Z-PROC': [220, 1020, 240, 780],'Z-FAB': [1040, 1200, 1030, 150]},
  },
  'microgrid-500': {
    centers: {
      'GRID-13K': [80, 100, 75, 130],
      'DS-13K': [200, 100, 195, 130],
      'CB-13K': [310, 100, 315, 130],
      'M-13K': [170, 250, 135, 290],
      'MV-LINE': [310, 250, 315, 290],
      'XFMR-1': [470, 250, 465, 290],
      'CB-BESS': [620, 250, 585, 290],
      'BUS-480': [720, 390, 705, 290],
      'M-480': [560, 360, 585, 130],
      'CB-LOAD': [620, 480, 705, 430],
      'CB-AUX': [410, 550, 465, 515],
      'CRIT-LOAD': [530, 550, 595, 515],
      'BESS-DC': [1120, 250, 1110, 110],
      'INV-1': [960, 250, 935, 110],
      'CB-PV': [840, 390, 845, 290],
      'PV-INV': [960, 390, 965, 290],
      'PLC-ESTOP': [1120, 390, 1110, 240],
      'M-DC': [840, 510, 845, 415],
      'CAP-DC': [960, 480, 965, 440],
      'DC-PV': [1120, 480, 1110, 375],
      'GND-DC': [960, 570, 845, 540],
      'GEN-PV': [1120, 580, 1110, 515],
    },
    zones: {'Z-GRID': [0, 350, 0, 380],'Z-XFMR': [370, 760, 390, 370],'Z-BESS': [780, 1200, 770, 410]},
  },
};

export function drawingLayout(topology: Topology) {
  const sheet = sheets[topology.id as PresetId];
  if (!sheet || !topology.nodes.every(n => sheet.centers[n.id])) return topology;
  return {
    ...topology,
    nodes: topology.nodes.map(n => {
      const [x, y, oldX, oldY] = sheet.centers[n.id];
      return n.layout.x === oldX && n.layout.y === oldY ? { ...n, layout: { x, y } } : n;
    }),
    zones: topology.zones.map(zone => {
      const z = sheet.zones[zone.id];
      const {x,y,width,height}=zone.bounds;
      return z && x===z[2] && width===z[3] && y===0 && height===620
        ? { ...zone, bounds: { x: z[0], y: 0, width: z[1]-z[0], height: 640 } } : zone;
    }),
  };
}

export function presetCenter(topology: Topology, id: string, at: LayoutCoord) {
  const center = sheets[topology.id as PresetId]?.centers[id];
  return center && center[0] === at.x && center[1] === at.y;
}
