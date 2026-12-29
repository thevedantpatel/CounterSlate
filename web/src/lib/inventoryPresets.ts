export interface PresetVariantRow {
  item_name: string;
  brand: string;
  base_uom: string;
  alt_uom?: string | null;
  conversion_factor?: number | null;
  hsn_code: string;
  gst_rate: number;
  track_batch_shade: boolean;
  qty: string;
  mrp: string;
}

export const PLYWOOD_CORES = ['Gurjan', 'Okoume', 'Poplar', 'Eucalyptus', 'HDHMR', 'MDF', 'WPC', 'Blockboard'];
export const PLYWOOD_GRADES = ['BWP 710', 'BWR', 'MR', 'Commercial', 'Calibrated', 'Marine'];
export const PLYWOOD_THICKNESS = ['19mm', '18mm', '16mm', '12mm', '9mm', '8mm', '6mm'];
export const PLYWOOD_SIZES: Array<{ label: string; sqft: number }> = [
  { label: '8×4', sqft: 32 },
  { label: '7×4', sqft: 28 },
  { label: '6×4', sqft: 24 },
  { label: '8×3', sqft: 24 },
  { label: '7×3', sqft: 21 },
];

export const LAMINATE_TYPES = ['1.0mm', '0.8mm', 'Liner', 'Acrylic', 'PVC', 'Veneer'];
export const LAMINATE_FINISHES = ['SF', 'Gloss', 'Matte', 'Texture', 'Fluted', 'Zero Matte'];

export const TILE_SIZES: Array<{ label: string; sqftPerBox: number }> = [
  { label: '2×4 ft', sqftPerBox: 16 },
  { label: '2×2 ft', sqftPerBox: 16 },
  { label: '4×2 ft', sqftPerBox: 16 },
  { label: '12×18 in', sqftPerBox: 9 },
  { label: '12×24 in', sqftPerBox: 10 },
  { label: '4×8 Slab', sqftPerBox: 32 },
];
export const TILE_FINISHES = ['GVT Glossy', 'Matte', 'Carving', 'Sugar', 'Parking', 'High Gloss'];

export const DOOR_CORES = ['Pine', 'Hardwood', 'WPC', 'Flush', 'Moulded', 'Teak Veneer'];
export const DOOR_THICKNESS = ['30mm', '32mm', '35mm', '38mm'];
export const DOOR_SIZES = ['78×30', '78×33', '78×36', '81×36', '84×36'];

export const HARDWARE_SUBTYPES: Record<string, { sizes: string[]; uom: string; hsn: string }> = {
  'Kitchen Basket': {
    sizes: ['15×20×4"', '17×20×4"', '19×20×6"', '21×20×8"', 'Cutlery', 'Thali', 'Cup & Saucer', 'Bottle Pull-Out'],
    uom: 'pcs',
    hsn: '8302',
  },
  'Tandem Box': {
    sizes: ['450mm 4"', '450mm 6"', '450mm 8"', '500mm 4"', '500mm 6"', '500mm 8"'],
    uom: 'set',
    hsn: '8302',
  },
  'Telescopic Channel': {
    sizes: ['10"', '12"', '14"', '16"', '18"', '20"', '22"', '24"'],
    uom: 'pair',
    hsn: '8302',
  },
  'Auto Hinges': {
    sizes: ['0 Crank', '8 Crank', '16 Crank', 'Soft Close 0C', 'Soft Close 8C', 'Soft Close 16C'],
    uom: 'pair',
    hsn: '8302',
  },
  'Cabinet Handles': {
    sizes: ['96mm', '128mm', '160mm', '192mm', '224mm', '288mm', 'Profile'],
    uom: 'pcs',
    hsn: '8302',
  },
  'Mortise Lock': {
    sizes: ['65mm', '85mm', '200mm Body', '240mm Body', 'With Cylinder'],
    uom: 'set',
    hsn: '8301',
  },
  Screws: {
    sizes: ['13×6', '19×6', '25×6', '32×6', '38×8', '50×8', '65×8', '75×8'],
    uom: 'box',
    hsn: '7318',
  },
  'Door Closer': {
    sizes: ['40kg', '60kg', '80kg', 'Concealed'],
    uom: 'pcs',
    hsn: '8302',
  },
  'Tower Bolt': {
    sizes: ['4"', '6"', '8"', '10"', '12"'],
    uom: 'pcs',
    hsn: '8302',
  },
};
export const HARDWARE_FINISHES = ['SS', 'Black', 'Antique', 'Rose Gold', 'Chrome', 'PVD Gold'];

export const ADHESIVE_SUBTYPES: Array<{ label: string; hsn: string; gst: number; defaultUnit: string }> = [
  { label: 'Tile Adhesive T1', hsn: '3214', gst: 18, defaultUnit: 'bag' },
  { label: 'Tile Adhesive T2', hsn: '3214', gst: 18, defaultUnit: 'bag' },
  { label: 'Tile Adhesive T3/T4', hsn: '3214', gst: 18, defaultUnit: 'bag' },
  { label: 'Epoxy Grout', hsn: '3214', gst: 18, defaultUnit: 'bucket' },
  { label: 'Wall Putty', hsn: '3214', gst: 18, defaultUnit: 'bag' },
  { label: 'White Cement', hsn: '2523', gst: 28, defaultUnit: 'bag' },
  { label: 'OPC/PPC Cement', hsn: '2523', gst: 28, defaultUnit: 'bag' },
  { label: 'Wood Glue', hsn: '3506', gst: 18, defaultUnit: 'bucket' },
  { label: 'Waterproofing', hsn: '3214', gst: 18, defaultUnit: 'tin' },
];
export const ADHESIVE_PACK_SIZES = ['500g', '1kg', '2kg', '5kg', '10kg', '20kg', '25kg', '40kg', '50kg'];
export const ADHESIVE_UNITS = ['bag', 'bucket', 'pouch', 'tin', 'kg'];

export function toggleChip<T>(list: T[], val: T): T[] {
  return list.includes(val) ? list.filter((x) => x !== val) : [...list, val];
}
