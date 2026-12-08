export type UserRole = 'customer' | 'admin';

export type OrderStatus =
  | 'Pending'
  | 'Confirmed'
  | 'Processing'
  | 'Dispatched'
  | 'Delivered'
  | 'Cancelled';

export interface StatusHistoryEntry {
  status: OrderStatus;
  timestamp: string;
  note?: string;
}

export interface DbProfile {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  shipping_address: string | null;
  role: UserRole;
  created_at: string;
}

export interface DbCategory {
  id: string;
  name: string;
  slug: string;
  image_url: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
}

export type BannerMediaType = 'image' | 'video';

export interface DbBanner {
  id: string;
  title: string;
  subtitle: string | null;
  cta_text: string;
  cta_link: string;
  image_url: string;
  media_type?: BannerMediaType;
  video_url?: string | null;
  poster_url?: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
}

export interface DbProduct {
  id: string;
  name: string;
  slug: string;
  sku?: string | null;
  description: string | null;
  price: number;
  compare_at_price: number | null;
  category_id: string | null;
  images: string[];
  highlights: string[];
  specs?: { label: string; value: string }[] | null;
  warranty?: string | null;
  in_box?: string[] | null;
  in_stock: boolean;
  stock_quantity?: number | null;
  cost_price?: number | null;
  is_featured: boolean;
  is_best_seller: boolean;
  is_new_arrival: boolean;
  is_combo: boolean;
  rating?: number | null;
  reviews_count?: number | null;
  created_at: string;
}

export interface DbProductReview {
  id: string;
  product_id: string;
  user_id?: string | null;
  order_id?: string | null;
  customer_name: string;
  customer_phone?: string | null;
  rating: number;
  title?: string | null;
  comment: string;
  verified_purchase: boolean;
  created_at: string;
}

export interface DbOrderItem {
  id: string;
  order_id: string;
  product_id: string | null;
  product_name: string;
  product_image: string | null;
  quantity: number;
  unit_price: number;
}

export interface DbOrder {
  id: string;
  order_number: string;
  user_id: string | null;
  customer_name: string;
  customer_phone: string;
  shipping_address: string;
  payment_method: string;
  payment_status?: string | null;
  razorpay_order_id?: string | null;
  razorpay_payment_id?: string | null;
  subtotal: number;
  shipping_fee: number;
  total_amount: number;
  status: OrderStatus;
  status_history: StatusHistoryEntry[];
  tracking_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface WidgetSectionConfig {
  id: string; // 'hot_deals' | 'new_arrivals' | 'featured' | 'combos'
  title: string;
  subtitle: string;
  badge?: string;
  enabled: boolean;
  sort_order: number;
  timer_enabled?: boolean;
  timer_hours?: number;
  discount_badge?: string;
  product_ids: string[];
}

export interface CustomWidgetConfig {
  id: string;
  title: string;
  tagline: string;
  badge?: string;
  description: string;
  price: number;
  mrp: number;
  discount_badge?: string;
  images: string[];
  features?: string[];
  is_active: boolean;
  button_text?: string;
  requires_device_selection?: boolean;
  supported_devices?: string[];
  updated_at?: string;
}

export interface DbStoreSettings {
  id: number;
  announcement_text: string;
  whatsapp_number: string;
  shipping_charge: number;
  free_shipping_above: number;
  cod_enabled: boolean;
  tagline?: string;
  widgets_config?: WidgetSectionConfig[];
  custom_widget?: CustomWidgetConfig | null;
}

export type OrderWithItems = DbOrder & {
  order_items?: DbOrderItem[];
};

export type LedgerEntryType = 'inward' | 'outward' | 'offline_sale' | 'return_in';
export type LedgerPaymentStatus = 'Paid' | 'Pending' | 'Partial' | 'N/A';

export interface LedgerCustomField {
  id: string;
  label: string;
  value: string;
}

export interface DbBusinessLedgerEntry {
  id: string;
  entry_type: LedgerEntryType;
  product_id: string | null;
  item_name: string;
  item_sku: string | null;
  category_label: string | null;
  quantity: number;
  inward_unit_price: number;
  outward_unit_price: number;
  extra_charges: number;
  party_name: string | null;
  party_type: string;
  party_phone: string | null;
  party_location: string | null;
  sales_channel: string;
  payment_mode: string;
  payment_status: LedgerPaymentStatus;
  reference_no: string | null;
  custom_fields: LedgerCustomField[];
  notes: string | null;
  stock_synced: boolean;
  entry_date: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
