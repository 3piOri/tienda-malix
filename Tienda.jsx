import React, { useState, useEffect, useRef, useMemo } from 'react';
import logo2026 from './Logo 2026.png';
import { createClient } from '@supabase/supabase-js';
import {
  Upload,
  Type,
  Shirt,
  Check,
  X,
  Info,
  MessageCircle,
  Search,
  Download,
  Trash2,
  Save,
  RotateCcw,
  RefreshCw,
  Move,
  Maximize2,
  AlignCenter,
  Plus,
  ShoppingBag,
  Settings,
  DollarSign,
  Database,
  Eye,
  Lock,
  Unlock,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Image as ImageIcon,
  Layers,
  ChevronRight,
  Ruler,
  ChevronDown,
  ChevronUp,
  Pipette
} from 'lucide-react';

// Asegurar que window.tailwind exista si el entorno de vista previa intenta configurarlo
if (typeof window !== 'undefined' && !window.tailwind) {
  window.tailwind = { config: {} };
}

import { initializeApp } from 'firebase/app';
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken,
  onAuthStateChanged
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot
} from 'firebase/firestore';

// ============================================================================
// 1. CONFIGURACIÓN DE FIREBASE (CON FALLBACK ROBUSTO INDEXEDDB PARA VERCEL)
// ============================================================================
let firebaseApp = null;
let auth = null;
let db = null;
let hasFirebase = false;

try {
  if (typeof __firebase_config !== 'undefined' && __firebase_config) {
    const firebaseConfig = JSON.parse(__firebase_config);
    firebaseApp = initializeApp(firebaseConfig);
    auth = getAuth(firebaseApp);
    db = getFirestore(firebaseApp);
    hasFirebase = true;
  }
} catch (err) {
  console.warn('Firebase no detectado, utilizando almacenamiento local IndexedDB persistente.', err);
}

const appId = typeof __app_id !== 'undefined' ? __app_id : 'el-perro-malix-store';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null;

async function supabaseGetSettings() {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('store_settings')
    .select('key,value');
  if (error) throw error;
  return (data || []).reduce((settings, row) => {
    settings[row.key] = row.value;
    return settings;
  }, {});
}

async function supabaseGetPublicStoreData() {
  if (!supabase) return null;

  const [pricesResult, storeInfoResult] = await Promise.all([
    supabase.from('public_prices').select('model,public_price,xxl_price'),
    supabase
      .from('public_store_info')
      .select('whatsapp_number')
      .eq('id', 1)
      .maybeSingle()
  ]);
  if (pricesResult.error) throw pricesResult.error;
  if (storeInfoResult.error) throw storeInfoResult.error;

  const prices = mapPublicPricesToProducts(pricesResult.data || []);
  const missingModels = CATALOG_PRODUCTS
    .filter((product) => !prices[product.id])
    .map((product) => product.model);
  if (missingModels.length > 0) {
    throw new Error(`Faltan precios públicos para los modelos: ${missingModels.join(', ')}`);
  }

  const whatsappNumber = String(storeInfoResult.data?.whatsapp_number || '').trim();
  if (whatsappNumber.replace(/\D/g, '').length < 10) {
    throw new Error('El número de WhatsApp público debe tener al menos 10 dígitos.');
  }

  return { prices, whatsappNumber };
}

async function supabaseSaveSetting(key, value) {
  if (!supabase) return false;
  const { error } = await supabase
    .from('store_settings')
    .upsert({ key, value }, { onConflict: 'key' });
  if (error) throw error;
  return true;
}

async function supabaseGetOrders() {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('orders')
    .select('order_data')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map((row) => row.order_data);
}

async function supabaseSaveOrder(order) {
  if (!supabase) return false;
  const { error } = await supabase
    .from('orders')
    .insert({
      id: order.id,
      status: order.status,
      created_at: order.createdAt,
      order_data: order
    });
  if (error) throw error;
  return true;
}

function stripAdminPin(config = {}) {
  const safeConfig = { ...config };
  delete safeConfig.adminPin;
  return safeConfig;
}

async function supabaseUpdateOrderStatus(orderId, status) {
  if (!supabase) return false;
  const { data: existing, error: readError } = await supabase
    .from('orders')
    .select('order_data')
    .eq('id', orderId)
    .single();
  if (readError) throw readError;
  const orderData = { ...existing.order_data, status };
  const { error } = await supabase
    .from('orders')
    .update({ status, order_data: orderData })
    .eq('id', orderId);
  if (error) throw error;
  return true;
}

async function supabaseDeleteOrder(orderId) {
  if (!supabase) return false;
  const { error } = await supabase
    .from('orders')
    .delete()
    .eq('id', orderId);
  if (error) throw error;
  return true;
}

// Helper IndexedDB para almacenar imágenes en alta resolución sin límite de 5MB de localStorage
const IDB_NAME = 'ElPerroMalixDB';
const IDB_VERSION = 1;

function openLocalDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = (e) => {
      const database = e.target.result;
      if (!database.objectStoreNames.contains('orders')) {
        database.createObjectStore('orders', { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains('settings')) {
        database.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAllOrders() {
  const database = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('orders', 'readonly');
    const store = tx.objectStore('orders');
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function idbSaveOrder(order) {
  const database = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('orders', 'readwrite');
    const store = tx.objectStore('orders');
    const req = store.put(order);
    req.onsuccess = () => resolve(order);
    req.onerror = () => reject(req.error);
  });
}

async function idbDeleteOrder(id) {
  const database = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('orders', 'readwrite');
    const store = tx.objectStore('orders');
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbGetSetting(key) {
  const database = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('settings', 'readonly');
    const store = tx.objectStore('settings');
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSaveSetting(key, value) {
  const database = await openLocalDB();
  return new Promise((resolve, reject) => {
    const tx = database.transaction('settings', 'readwrite');
    const store = tx.objectStore('settings');
    const req = store.put({ key, value });
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function addPngDpi(dataUrl, dpi) {
  const binary = atob(dataUrl.split(',')[1]);
  const pngBytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    pngBytes[i] = binary.charCodeAt(i);
  }

  const physChunk = new Uint8Array(21);
  const view = new DataView(physChunk.buffer);
  const pixelsPerMeter = Math.round(dpi / 0.0254);
  view.setUint32(0, 9);
  view.setUint32(4, 0x70485973);
  view.setUint32(8, pixelsPerMeter);
  view.setUint32(12, pixelsPerMeter);
  physChunk[16] = 1;
  view.setUint32(17, crc32(physChunk.subarray(4, 17)));

  const output = new Uint8Array(pngBytes.length + physChunk.length);
  output.set(pngBytes.subarray(0, 33), 0);
  output.set(physChunk, 33);
  output.set(pngBytes.subarray(33), 33 + physChunk.length);

  let base64 = '';
  for (let offset = 0; offset < output.length; offset += 8192) {
    base64 += String.fromCharCode(...output.subarray(offset, offset + 8192));
  }
  return `data:image/png;base64,${btoa(base64)}`;
}

function getTextGlyphMetrics(text, fontStyle, fontWeight, fontSize, fontFamily) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  const lines = text.split('\n');
  let width = 0;
  let maxAscent = 0;
  let maxDescent = 0;
  lines.forEach((line) => {
    const metrics = ctx.measureText(line);
    const glyphWidth =
      metrics.actualBoundingBoxLeft !== undefined &&
      metrics.actualBoundingBoxRight !== undefined
        ? metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight
        : metrics.width;
    width = Math.max(width, glyphWidth);
    maxAscent = Math.max(maxAscent, metrics.actualBoundingBoxAscent || 0);
    maxDescent = Math.max(maxDescent, metrics.actualBoundingBoxDescent || 0);
  });

  const lineHeight = fontSize * 1.15;
  const height = maxAscent + maxDescent + (lines.length - 1) * lineHeight;
  return { width, height: Math.max(height, fontSize) };
}

// ============================================================================
// 2. DATOS DEL CATÁLOGO OFICIAL (20 MODELOS EXACTOS DEL PDF) Y COLORES
// ============================================================================
const CATALOG_PRODUCTS = [
  {
    id: 'C0250',
    model: 'C0250',
    name: 'Playera Cuello Redondo Manga Corta Unisex',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '180 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-unisex',
    isNeon: false,
    defaultBasePrice: 95,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'S', width: '45.7 cm', length: '70.5 cm' },
      { label: 'M', width: '50.8 cm', length: '73 cm' },
      { label: 'L', width: '55.8 cm', length: '75.6 cm' },
      { label: 'XL', width: '60.9 cm', length: '78 cm' },
      { label: 'XXL', width: '66 cm', length: '80.7 cm' }
    ]
  },
  {
    id: 'C0250-NEON',
    model: 'C0250 NEÓN',
    name: 'Playera Cuello Redondo Manga Corta Unisex Neón',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '180 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-unisex',
    isNeon: true,
    defaultBasePrice: 105,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'S', width: '45.7 cm', length: '70.5 cm' },
      { label: 'M', width: '50.8 cm', length: '73 cm' },
      { label: 'L', width: '55.8 cm', length: '75.6 cm' },
      { label: 'XL', width: '60.9 cm', length: '78 cm' },
      { label: 'XXL', width: '66 cm', length: '80.7 cm' }
    ]
  },
  {
    id: 'C0300',
    model: 'C0300',
    name: 'Playera Cuello Redondo Manga Corta Unisex 100% Algodón',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '200 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-unisex',
    isNeon: false,
    defaultBasePrice: 110,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'S', width: '45.7 cm', length: '70.5 cm' },
      { label: 'M', width: '50.8 cm', length: '73 cm' },
      { label: 'L', width: '55.8 cm', length: '75.6 cm' },
      { label: 'XL', width: '60.9 cm', length: '78 cm' },
      { label: 'XXL', width: '66 cm', length: '80.7 cm' }
    ]
  },
  {
    id: 'J0300',
    model: 'J0300',
    name: 'Playera Cuello Redondo Unisex Juvenil',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Juvenil',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '200 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-unisex',
    isNeon: false,
    defaultBasePrice: 95,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'XS', age: '8 AÑOS', width: '40.6 cm', length: '50.8 cm' },
      { label: 'S', age: '9 AÑOS', width: '43.2 cm', length: '55.9 cm' },
      { label: 'M', age: '10 AÑOS', width: '45.7 cm', length: '61 cm' },
      { label: 'L', age: '12 AÑOS', width: '48.3 cm', length: '63.5 cm' },
      { label: 'XL', age: '14 AÑOS', width: '50.8 cm', length: '67.3 cm' }
    ]
  },
  {
    id: 'N0300',
    model: 'N0300',
    name: 'Playera Cuello Redondo Unisex de Niño',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Niños',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '200 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-unisex',
    isNeon: false,
    defaultBasePrice: 85,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'S', age: '4 AÑOS', width: '35.6 cm', length: '44.5 cm' },
      { label: 'M', age: '5 AÑOS', width: '38 cm', length: '47 cm' },
      { label: 'L', age: '6 AÑOS', width: '40.6 cm', length: '49.5 cm' },
      { label: 'XL', age: '7 AÑOS', width: '43.2 cm', length: '52 cm' }
    ]
  },
  {
    id: 'B0300',
    model: 'B0300',
    name: 'Playera Cuello Redondo Unisex Bebés',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Bebés',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '200 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-unisex',
    isNeon: false,
    defaultBasePrice: 80,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: '1/2T', age: '1 AÑO', width: '30.5 cm', length: '36.8 cm' },
      { label: '2/3T', age: '2 AÑOS', width: '33 cm', length: '39.4 cm' },
      { label: '3/4T', age: '3 AÑOS', width: '35.6 cm', length: '41.9 cm' }
    ]
  },
  {
    id: 'C0306',
    model: 'C0306',
    name: 'Playera Cuello V Unisex 100% Algodón',
    category: 'PLAYERA',
    subcategory: 'Cuello V Manga Corta',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '170 gr/m²',
    fabric: 'Chifón',
    shape: 'vneck-unisex',
    isNeon: false,
    defaultBasePrice: 115,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'XS', width: '43.2 cm', length: '67.9 cm' },
      { label: 'S', width: '45.7 cm', length: '70.5 cm' },
      { label: 'M', width: '50.8 cm', length: '73 cm' },
      { label: 'L', width: '55.9 cm', length: '75.6 cm' },
      { label: 'XL', width: '61 cm', length: '78 cm' }
    ]
  },
  {
    id: 'C0356',
    model: 'C0356',
    name: 'Playera Cuello V Unisex 50/50',
    category: 'PLAYERA',
    subcategory: 'Cuello V Manga Corta',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '180 gr/m²',
    fabric: 'Chifón',
    shape: 'vneck-unisex',
    isNeon: false,
    defaultBasePrice: 105,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'XS', width: '43.2 cm', length: '67.9 cm' },
      { label: 'S', width: '45.7 cm', length: '70.5 cm' },
      { label: 'M', width: '50.8 cm', length: '73 cm' },
      { label: 'L', width: '55.9 cm', length: '75.6 cm' },
      { label: 'XL', width: '61 cm', length: '78 cm' }
    ]
  },
  {
    id: 'C0304',
    model: 'C0304',
    name: 'Playera Manga Larga Unisex',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Larga',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '200 gr/m²',
    fabric: 'Chifón',
    shape: 'longsleeve-unisex',
    isNeon: false,
    defaultBasePrice: 140,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 40 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'S', width: '45.7 cm', length: '70.5 cm' },
      { label: 'M', width: '50.8 cm', length: '73 cm' },
      { label: 'L', width: '55.9 cm', length: '75.6 cm' },
      { label: 'XL', width: '61 cm', length: '78 cm' },
      { label: 'XXL', width: '66 cm', length: '80.6 cm' }
    ]
  },
  {
    id: 'C0354',
    model: 'C0354',
    name: 'Playera Manga Larga Jaspe Unisex',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Larga',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '180 gr/m²',
    fabric: 'Chifón',
    shape: 'longsleeve-unisex',
    isNeon: false,
    defaultBasePrice: 135,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 40 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'S', width: '45.7 cm', length: '70.5 cm' },
      { label: 'M', width: '50.8 cm', length: '73 cm' },
      { label: 'L', width: '55.9 cm', length: '75.6 cm' },
      { label: 'XL', width: '61 cm', length: '78 cm' },
      { label: 'XXL', width: '66 cm', length: '80.6 cm' }
    ]
  },
  {
    id: '6400',
    model: '6400',
    name: 'Playera Cuello Redondo Unisex Algodón Peinado',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Unisex',
    quality: 'Alta',
    composition: '100% Algodón Peinado',
    weight: '160 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-unisex',
    isNeon: false,
    defaultBasePrice: 135,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'S', width: '45.7 cm', length: '68.5 cm' },
      { label: 'M', width: '50.8 cm', length: '73 cm' },
      { label: 'L', width: '55.8 cm', length: '76.2 cm' },
      { label: 'XL', width: '61 cm', length: '78 cm' },
      { label: 'XXL', width: '66 cm', length: '78.7 cm' }
    ]
  },
  {
    id: '6400D',
    model: '6400D',
    name: 'Playera Cuello Redondo Mujer Algodón Peinado',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Mujer',
    quality: 'Alta',
    composition: '100% Algodón Peinado',
    weight: '130 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-women',
    isNeon: false,
    defaultBasePrice: 130,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'S', width: '40.6 cm', length: '64 cm' },
      { label: 'M', width: '42.7 cm', length: '64.7 cm' },
      { label: 'L', width: '44 cm', length: '65.4 cm' },
      { label: 'XL', width: '45 cm', length: '67.9 cm' }
    ]
  },
  {
    id: 'D0250',
    model: 'D0250',
    name: 'Playera Cuello Redondo Dama 50/50',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Mujer',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '180 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-women',
    isNeon: false,
    defaultBasePrice: 95,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    sizeNote: 'Para las tallas L y XL es posible que el área de impresión sea de 35 × 45 cm.',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'S', width: '41.3 cm', length: '59.7 cm' },
      { label: 'M', width: '43.8 cm', length: '62.2 cm' },
      { label: 'L', width: '48.9 cm', length: '64.8 cm' },
      { label: 'XL', width: '54 cm', length: '67.3 cm' }
    ]
  },
  {
    id: 'D0250-NEON',
    model: 'D0250 NEÓN',
    name: 'Playera Cuello Redondo Dama Neón',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Mujer',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '180 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-women',
    isNeon: true,
    defaultBasePrice: 105,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    sizeNote: 'Para las tallas L y XL es posible que el área de impresión sea de 35 × 45 cm.',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'S', width: '41.3 cm', length: '59.7 cm' },
      { label: 'M', width: '43.8 cm', length: '62.2 cm' },
      { label: 'L', width: '48.9 cm', length: '64.8 cm' },
      { label: 'XL', width: '54 cm', length: '67.3 cm' }
    ]
  },
  {
    id: 'D0300',
    model: 'D0300',
    name: 'Playera Cuello Redondo Dama 100% Algodón',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Corta',
    cut: 'Mujer',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '200 gr/m²',
    fabric: 'Chifón',
    shape: 'crew-women',
    isNeon: false,
    defaultBasePrice: 110,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    sizeNote: 'Para las tallas L y XL es posible que el área de impresión sea de 35 × 45 cm.',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'XS', width: '38.7 cm', length: '57.2 cm' },
      { label: 'S', width: '41.3 cm', length: '59.7 cm' },
      { label: 'M', width: '43.8 cm', length: '62.2 cm' },
      { label: 'L', width: '48.9 cm', length: '64.8 cm' },
      { label: 'XL', width: '54 cm', length: '67.3 cm' }
    ]
  },
  {
    id: 'D0306',
    model: 'D0306',
    name: 'Playera Cuello V Dama 100% Algodón',
    category: 'PLAYERA',
    subcategory: 'Cuello V Manga Corta',
    cut: 'Mujer',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '170 gr/m²',
    fabric: 'Chifón',
    shape: 'vneck-women',
    isNeon: false,
    defaultBasePrice: 115,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'XS', width: '38.7 cm', length: '57.2 cm' },
      { label: 'S', width: '41.3 cm', length: '59.7 cm' },
      { label: 'M', width: '43.8 cm', length: '62.2 cm' },
      { label: 'L', width: '48.9 cm', length: '64.8 cm' },
      { label: 'XL', width: '54 cm', length: '67.3 cm' }
    ]
  },
  {
    id: 'D0356',
    model: 'D0356',
    name: 'Playera Cuello V Dama 50/50',
    category: 'PLAYERA',
    subcategory: 'Cuello V Manga Corta',
    cut: 'Mujer',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '180 gr/m²',
    fabric: 'Chifón',
    shape: 'vneck-women',
    isNeon: false,
    defaultBasePrice: 105,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 12 cm',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'XS', width: '38.7 cm', length: '57.2 cm' },
      { label: 'S', width: '41.3 cm', length: '59.7 cm' },
      { label: 'M', width: '43.8 cm', length: '62.2 cm' },
      { label: 'L', width: '48.9 cm', length: '64.8 cm' },
      { label: 'XL', width: '54 cm', length: '67.3 cm' }
    ]
  },
  {
    id: 'D0304',
    model: 'D0304',
    name: 'Playera Manga Larga Dama',
    category: 'PLAYERA',
    subcategory: 'Cuello Redondo Manga Larga',
    cut: 'Mujer',
    quality: 'Básica',
    composition: '100% Algodón',
    weight: '200 gr/m²',
    fabric: 'Chifón',
    shape: 'longsleeve-women',
    isNeon: false,
    defaultBasePrice: 140,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '26 × 32 cm',
    printAreaSleeve: '10 × 40 cm',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'XS', width: '38.7 cm', length: '61.6 cm' },
      { label: 'S', width: '41.3 cm', length: '63.5 cm' },
      { label: 'M', width: '43.8 cm', length: '65.4 cm' },
      { label: 'L', width: '48.9 cm', length: '67.3 cm' },
      { label: 'XL', width: '54 cm', length: '69.2 cm' }
    ]
  },
  {
    id: 'C0700',
    model: 'C0700',
    name: 'Sudadera Cuello Redondo Unisex',
    category: 'SUDADERA',
    subcategory: 'Cuello Redondo Manga Larga',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '285 gr/m²',
    fabric: 'Felpa',
    shape: 'sweatshirt-unisex',
    isNeon: false,
    defaultBasePrice: 230,
    printAreaFront: '40 × 50 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 40 cm',
    printRatio: { w: 40, h: 50 },
    sizes: [
      { label: 'S', width: '50.8 cm', length: '66.7 cm' },
      { label: 'M', width: '55.9 cm', length: '69.2 cm' },
      { label: 'L', width: '61 cm', length: '71.8 cm' },
      { label: 'XL', width: '66 cm', length: '74.3 cm' },
      { label: 'XXL', width: '71.1 cm', length: '76.8 cm' }
    ]
  },
  {
    id: 'C0701',
    model: 'C0701',
    name: 'Sudadera Capucha y Cangurera Unisex',
    category: 'SUDADERA',
    subcategory: 'Capucha y Cangurera',
    cut: 'Unisex',
    quality: 'Básica',
    composition: '50% Algodón / 50% Poliéster',
    weight: '285 gr/m²',
    fabric: 'Felpa',
    shape: 'hoodie-unisex',
    isNeon: false,
    defaultBasePrice: 275,
    printAreaFront: '26 × 32 cm',
    printAreaBack: '40 × 50 cm',
    printAreaSleeve: '10 × 40 cm',
    printRatio: { w: 26, h: 32 },
    sizes: [
      { label: 'S', width: '50.8 cm', length: '66.7 cm' },
      { label: 'M', width: '55.9 cm', length: '69.2 cm' },
      { label: 'L', width: '61 cm', length: '71.8 cm' },
      { label: 'XL', width: '66 cm', length: '74.3 cm' },
      { label: 'XXL', width: '71.1 cm', length: '76.8 cm' }
    ]
  }
];

const productPhotoPath = (filename) => `${import.meta.env.BASE_URL}${filename}`;
const REAL_PRODUCT_PHOTOS = {
  C0700: productPhotoPath('C0700-real-photo.png'),
  C0300: productPhotoPath('C0300-real-photo.png'),
  D0304: productPhotoPath('D0304-real-photo.png'),
  C0250: productPhotoPath('C0250-real-photo.png'),
  'C0250-NEON': productPhotoPath('C0250-real-photo.png'),
  J0300: productPhotoPath('J0300-real-photo.png'),
  N0300: productPhotoPath('N0300-real-photo.png'),
  B0300: productPhotoPath('B0300-real-photo.png'),
  C0306: productPhotoPath('C0306-real-photo.png'),
  C0356: productPhotoPath('C0356-real-photo.png'),
  C0304: productPhotoPath('C0304-real-photo.png'),
  C0354: productPhotoPath('C0354-real-photo.png'),
  6400: productPhotoPath('6400-real-photo.png'),
  '6400D': productPhotoPath('6400D-real-photo.png'),
  D0250: productPhotoPath('D0250-real-photo.png'),
  'D0250-NEON': productPhotoPath('D0250-real-photo.png'),
  D0300: productPhotoPath('D0300-real-photo.png'),
  D0306: productPhotoPath('D0306-real-photo.png'),
  D0356: productPhotoPath('D0356-real-photo.png'),
  C0701: productPhotoPath('C0701-real-photo.png')
};

const DELIVERY_SERVICES = [
  {
    id: '99-minutos',
    name: '99 Minutos',
    days: '2-5 días',
    price: 99
  },
  {
    id: 'estafeta',
    name: 'Estafeta',
    days: '4-6 días',
    price: 170
  }
];

// Paleta exacta de 33 colores estándar como en la imagen de referencia + 4 tonos neón
function normalizeProductModel(model) {
  return String(model || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function mapPublicPricesToProducts(rows) {
  const productsByModel = new Map();
  CATALOG_PRODUCTS.forEach((product) => {
    productsByModel.set(normalizeProductModel(product.model), product);
    productsByModel.set(normalizeProductModel(product.id), product);
  });

  return rows.reduce((prices, row) => {
    const product = productsByModel.get(normalizeProductModel(row.model_key));
    const publicPrice = Number(row.public_price);
    const xxlPrice = row.xxl_price == null ? null : Number(row.xxl_price);
    if (!product || !Number.isFinite(publicPrice) || publicPrice <= 0) return prices;

    prices[product.id] = {
      publicPrice,
      xxlPrice: Number.isFinite(xxlPrice) && xxlPrice >= publicPrice ? xxlPrice : null
    };
    return prices;
  }, {});
}

const STANDARD_COLORS = [
  { id: 'blanco', name: 'Blanco', hex: '#FFFFFF', isLight: true },
  { id: 'negro', name: 'Negro', hex: '#1B1C1E', isLight: false },
  { id: 'gris-claro', name: 'Gris Claro', hex: '#D3D3D3', isLight: true },
  { id: 'gris-oxford', name: 'Gris Oxford', hex: '#57585A', isLight: false },
  { id: 'gris-jaspe', name: 'Gris Jaspe', hex: '#C6C7C9', isLight: true },

  { id: 'arena', name: 'Arena / Crema', hex: '#EFE4C8', isLight: true },
  { id: 'caqui', name: 'Caqui', hex: '#A59E7F', isLight: true },
  { id: 'cafe-oscuro', name: 'Café Oscuro', hex: '#47301C', isLight: false },
  { id: 'vino', name: 'Vino / Guinda', hex: '#581632', isLight: false },
  { id: 'rojo-ladrillo', name: 'Rojo Ladrillo', hex: '#7C1D1B', isLight: false },

  { id: 'terracota', name: 'Terracota', hex: '#9E5338', isLight: false },
  { id: 'rojo-vivo', name: 'Rojo Vivo', hex: '#CC0909', isLight: false },
  { id: 'naranja', name: 'Naranja', hex: '#DF642A', isLight: false },
  { id: 'amarillo-mango', name: 'Amarillo Mango', hex: '#F3B62C', isLight: true },
  { id: 'amarillo-canario', name: 'Amarillo Canario', hex: '#F6E70E', isLight: true },

  { id: 'verde-lima-pastel', name: 'Verde Lima Claro', hex: '#B4CF7E', isLight: true },
  { id: 'verde-bosque', name: 'Verde Bosque', hex: '#49735A', isLight: false },
  { id: 'verde-olivo', name: 'Verde Olivo', hex: '#5B5645', isLight: false },
  { id: 'verde-pino', name: 'Verde Pino', hex: '#233627', isLight: false },
  { id: 'azul-marino', name: 'Azul Marino', hex: '#1E2A4A', isLight: false },

  { id: 'azul-pizarra', name: 'Azul Pizarra', hex: '#3A4E6C', isLight: false },
  { id: 'azul-rey', name: 'Azul Rey', hex: '#2D5298', isLight: false },
  { id: 'turquesa', name: 'Azul Turquesa', hex: '#429BB0', isLight: false },
  { id: 'azul-cielo', name: 'Azul Cielo', hex: '#7AA3D6', isLight: true },
  { id: 'azul-pastel', name: 'Azul Pastel', hex: '#BDD1E8', isLight: true },

  { id: 'verde-menta', name: 'Verde Menta', hex: '#BEE6C4', isLight: true },
  { id: 'rosa-pastel', name: 'Rosa Pastel', hex: '#E8CDD4', isLight: true },
  { id: 'rosa-viejo', name: 'Rosa Viejo', hex: '#CC7E78', isLight: true },
  { id: 'magenta', name: 'Magenta / Bugambilia', hex: '#B3157B', isLight: false },
  { id: 'morado-oscuro', name: 'Morado Oscuro', hex: '#47286D', isLight: false },

  { id: 'violeta', name: 'Violeta', hex: '#79468E', isLight: false },
  { id: 'cian', name: 'Azul Cian', hex: '#18B6D8', isLight: true },
  { id: 'coral', name: 'Coral', hex: '#F37C6D', isLight: true }
];

const NEON_EXTRA_COLORS = [
  { id: 'neon-rosa', name: 'Rosa Neón', hex: '#FF3E8A', isLight: false },
  { id: 'neon-verde', name: 'Verde Neón', hex: '#88FF00', isLight: true },
  { id: 'neon-naranja', name: 'Naranja Neón', hex: '#FF5E00', isLight: false },
  { id: 'neon-amarillo', name: 'Amarillo Neón', hex: '#E6FF00', isLight: true }
];

// Fuentes precargadas del rubro textil/urbano/deportivo
const DESIGN_FONTS = [
  { name: 'Aero Matics Italic', family: "'Barlow Condensed', sans-serif", style: 'italic', weight: '800', label: 'Aero Matics Italic (Marca)' },
  { name: 'Anton', family: "'Anton', sans-serif", style: 'normal', weight: '400', label: 'Anton Impacto Urbano' },
  { name: 'Bebas Neue', family: "'Bebas Neue', sans-serif", style: 'normal', weight: '400', label: 'Bebas Neue Varsity' },
  { name: 'Oswald', family: "'Oswald', sans-serif", style: 'normal', weight: '700', label: 'Oswald Deportivo' },
  { name: 'Montserrat', family: "'Montserrat', sans-serif", style: 'normal', weight: '800', label: 'Montserrat Moderno' },
  { name: 'Pacifico', family: "'Pacifico', cursive", style: 'normal', weight: '400', label: 'Pacifico Script Vintage' },
  { name: 'Permanent Marker', family: "'Permanent Marker', cursive", style: 'normal', weight: '400', label: 'Marker Streetwear' },
  { name: 'Playfair Display', family: "'Playfair Display', serif", style: 'italic', weight: '700', label: 'Playfair Editorial' },
  { name: 'Press Start 2P', family: "'Press Start 2P', monospace", style: 'normal', weight: '400', label: 'Arcade Pixel 8-Bit' }
];

// ============================================================================
// 3. LOGOTIPO OFICIAL DE MARCA "EL PERRO MALIX"
// ============================================================================
function MalixLogo({ className = 'h-10' }) {
  return (
    <div className={`inline-flex items-center gap-2 sm:gap-3 select-none ${className}`}>
      <img
        src={logo2026}
        alt="El Perro Malix"
        className="h-full w-auto object-contain"
      />
      <span className="text-[10px] sm:text-sm font-extrabold tracking-[0.16em] uppercase text-[#626A27] whitespace-nowrap">
        Street Wear
      </span>
    </div>
  );
}

// ============================================================================
// 4. COMPONENTE DE MOCKUP FOTOGRÁFICO REALISTA DE PRENDA (FRENTE Y ATRÁS)
// ============================================================================
// Renderiza texturas de estudio fotográfico reales sobre un lienzo OffscreenCanvas
// con pliegues naturales de tela, tejido jersey/felpa, canalé de cuello, costuras
// dobles y sombreado 3D realista para cualquier color seleccionado.
function GarmentPhotoMockup({ shape, side, colorHex }) {
  const [renderedSrc, setRenderedSrc] = useState('');

  useEffect(() => {
    let isCancelled = false;
    const width = 640;
    const height = 740;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    // Parsear color base
    const cleanHex = colorHex.replace('#', '');
    const r = parseInt(cleanHex.substring(0, 2), 16) || 30;
    const g = parseInt(cleanHex.substring(2, 4), 16) || 30;
    const b = parseInt(cleanHex.substring(4, 6), 16) || 30;
    const luminance = (r * 299 + g * 587 + b * 114) / 1000;
    const isVeryDark = luminance < 45;
    const isLight = luminance > 185;

    // 1. Construir trazado fotográfico realista de cada silueta
    const buildGarmentPath = (c) => {
      c.beginPath();
      if (shape === 'crew-women' || shape === 'vneck-women') {
        // Corte silueteado de dama con cintura entallada y mangas cortas ajustadas
        c.moveTo(256, 74);
        if (shape === 'vneck-women' && side === 'Frente') {
          c.lineTo(320, 162);
          c.lineTo(384, 74);
        } else {
          c.quadraticCurveTo(320, side === 'Frente' ? 116 : 90, 384, 74);
        }
        c.lineTo(458, 98);
        c.quadraticCurveTo(514, 148, 568, 206);
        c.lineTo(516, 268);
        c.quadraticCurveTo(482, 240, 452, 218);
        // Entalle cintura dama
        c.bezierCurveTo(438, 320, 444, 460, 464, 678);
        c.quadraticCurveTo(320, 690, 176, 678);
        c.bezierCurveTo(196, 460, 202, 320, 188, 218);
        c.quadraticCurveTo(158, 240, 124, 268);
        c.lineTo(72, 206);
        c.quadraticCurveTo(126, 148, 182, 98);
        c.closePath();
      } else if (shape === 'longsleeve-women') {
        // Manga larga corte dama silueteado
        c.moveTo(256, 74);
        c.quadraticCurveTo(320, side === 'Frente' ? 116 : 90, 384, 74);
        c.lineTo(456, 98);
        c.quadraticCurveTo(525, 310, 586, 566);
        c.lineTo(534, 582);
        c.quadraticCurveTo(486, 392, 452, 232);
        c.bezierCurveTo(438, 330, 444, 465, 464, 678);
        c.quadraticCurveTo(320, 690, 176, 678);
        c.bezierCurveTo(196, 465, 202, 330, 188, 232);
        c.quadraticCurveTo(154, 392, 106, 582);
        c.lineTo(54, 566);
        c.quadraticCurveTo(115, 310, 184, 98);
        c.closePath();
      } else if (shape === 'longsleeve-unisex') {
        // Manga larga corte recto unisex
        c.moveTo(250, 72);
        c.quadraticCurveTo(320, side === 'Frente' ? 114 : 88, 390, 72);
        c.lineTo(474, 98);
        c.quadraticCurveTo(548, 320, 608, 578);
        c.lineTo(550, 594);
        c.quadraticCurveTo(498, 398, 462, 238);
        c.lineTo(464, 682);
        c.quadraticCurveTo(320, 692, 176, 682);
        c.lineTo(178, 238);
        c.quadraticCurveTo(142, 398, 90, 594);
        c.lineTo(32, 578);
        c.quadraticCurveTo(92, 320, 166, 98);
        c.closePath();
      } else if (shape === 'sweatshirt-unisex') {
        // Sudadera cuello redondo felpa (C0700)
        c.moveTo(246, 74);
        c.quadraticCurveTo(320, side === 'Frente' ? 118 : 90, 394, 74);
        c.lineTo(484, 104);
        c.quadraticCurveTo(556, 325, 612, 580);
        c.lineTo(546, 598);
        c.quadraticCurveTo(498, 405, 468, 248);
        c.lineTo(470, 684);
        c.quadraticCurveTo(320, 694, 170, 684);
        c.lineTo(172, 248);
        c.quadraticCurveTo(142, 405, 94, 598);
        c.lineTo(28, 580);
        c.quadraticCurveTo(84, 325, 156, 104);
        c.closePath();
      } else if (shape === 'hoodie-unisex') {
        // Sudadera con capucha y cangurera (C0701)
        c.moveTo(242, 86);
        // Contorno volumétrico de la capucha
        c.bezierCurveTo(234, 24, 276, 14, 320, 14);
        c.bezierCurveTo(364, 14, 406, 24, 398, 86);
        c.lineTo(486, 108);
        c.quadraticCurveTo(558, 325, 612, 580);
        c.lineTo(546, 598);
        c.quadraticCurveTo(498, 405, 468, 248);
        c.lineTo(470, 684);
        c.quadraticCurveTo(320, 694, 170, 684);
        c.lineTo(172, 248);
        c.quadraticCurveTo(142, 405, 94, 598);
        c.lineTo(28, 580);
        c.quadraticCurveTo(82, 325, 154, 108);
        c.closePath();
      } else {
        // Playera clásica cuello redondo o cuello V unisex (C0300, C0250, 6400, C0306, etc.)
        c.moveTo(250, 72);
        if (shape === 'vneck-unisex' && side === 'Frente') {
          c.lineTo(320, 160);
          c.lineTo(390, 72);
        } else {
          c.quadraticCurveTo(320, side === 'Frente' ? 114 : 88, 390, 72);
        }
        c.lineTo(474, 98);
        c.quadraticCurveTo(536, 156, 594, 222);
        c.lineTo(530, 286);
        c.quadraticCurveTo(492, 254, 462, 232);
        c.lineTo(464, 682);
        c.quadraticCurveTo(320, 692, 176, 682);
        c.lineTo(178, 232);
        c.quadraticCurveTo(148, 254, 110, 286);
        c.lineTo(46, 222);
        c.quadraticCurveTo(104, 156, 166, 98);
        c.closePath();
      }
    };

    // 2. Sombra de estudio detrás de la prenda
    ctx.save();
    ctx.shadowColor = 'rgba(15, 20, 15, 0.24)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 14;
    buildGarmentPath(ctx);
    ctx.fillStyle = colorHex;
    ctx.fill();
    ctx.restore();

    // 3. Recortar interior de la prenda para aplicar iluminación de estudio, pliegues y trama textil
    ctx.save();
    buildGarmentPath(ctx);
    ctx.clip();

    // Color base
    ctx.fillStyle = colorHex;
    ctx.fillRect(0, 0, width, height);

    // Iluminación cilíndrica de estudio fotográfico (luz central suave y caída en costados)
    const bodyGrad = ctx.createLinearGradient(140, 0, 500, 0);
    bodyGrad.addColorStop(0, 'rgba(0,0,0,0.22)');
    bodyGrad.addColorStop(0.18, 'rgba(0,0,0,0.04)');
    bodyGrad.addColorStop(0.48, isVeryDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.18)');
    bodyGrad.addColorStop(0.82, 'rgba(0,0,0,0.04)');
    bodyGrad.addColorStop(1, 'rgba(0,0,0,0.24)');
    ctx.fillStyle = bodyGrad;
    ctx.fillRect(0, 0, width, height);

    // Pliegues naturales de caída de tela (axilas, pecho y torso)
    const folds = [
      { x1: 185, y1: 228, x2: 235, y2: 390, w: 28, alpha: 0.14 },
      { x1: 455, y1: 228, x2: 405, y2: 395, w: 30, alpha: 0.15 },
      { x1: 215, y1: 430, x2: 205, y2: 660, w: 34, alpha: 0.09 },
      { x1: 425, y1: 420, x2: 435, y2: 655, w: 32, alpha: 0.1 },
      { x1: 310, y1: 490, x2: 335, y2: 675, w: 40, alpha: 0.06 }
    ];

    folds.forEach((f) => {
      const fGrad = ctx.createLinearGradient(f.x1 - f.w, f.y1, f.x2 + f.w, f.y2);
      fGrad.addColorStop(0, 'rgba(0,0,0,0)');
      fGrad.addColorStop(0.45, `rgba(0,0,0,${isVeryDark ? f.alpha * 1.4 : f.alpha})`);
      fGrad.addColorStop(
        0.65,
        `rgba(255,255,255,${isVeryDark ? f.alpha * 0.75 : f.alpha * 0.65})`
      );
      fGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.strokeStyle = fGrad;
      ctx.lineWidth = f.w;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(f.x1, f.y1);
      ctx.quadraticCurveTo((f.x1 + f.x2) / 2 + 8, (f.y1 + f.y2) / 2, f.x2, f.y2);
      ctx.stroke();
    });

    // Sombra en unión de mangas (sisas)
    const drawSleeveCrease = (sx, sy, ex, ey) => {
      ctx.strokeStyle = isVeryDark ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.16)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo((sx + ex) / 2 + (sx < 320 ? 12 : -12), (sy + ey) / 2, ex, ey);
      ctx.stroke();

      // Pespunte de costura realista
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(sx + (sx < 320 ? 4 : -4), sy);
      ctx.quadraticCurveTo(
        (sx + ex) / 2 + (sx < 320 ? 16 : -16),
        (sy + ey) / 2,
        ex + (sx < 320 ? 4 : -4),
        ey
      );
      ctx.stroke();
      ctx.restore();
    };

    if (shape === 'crew-women' || shape === 'vneck-women' || shape === 'longsleeve-women') {
      drawSleeveCrease(182, 98, 188, 218);
      drawSleeveCrease(458, 98, 452, 218);
    } else {
      drawSleeveCrease(166, 98, 178, 232);
      drawSleeveCrease(474, 98, 462, 232);
    }

    // Dobladillo inferior con doble pespunte (o pretina acanalada en sudaderas)
    if (shape === 'sweatshirt-unisex' || shape === 'hoodie-unisex') {
      ctx.fillStyle = 'rgba(0,0,0,0.12)';
      ctx.fillRect(165, 642, 310, 48);
      ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.15)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(165, 642);
      ctx.lineTo(475, 642);
      ctx.stroke();
    } else {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.2)' : 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(175, 666);
      ctx.quadraticCurveTo(320, 676, 465, 666);
      ctx.moveTo(175, 671);
      ctx.quadraticCurveTo(320, 681, 465, 671);
      ctx.stroke();
      ctx.restore();
    }

    // Detalles específicos de cuello, etiqueta interior, capucha y bolsa cangurera
    if (shape === 'hoodie-unisex') {
      if (side === 'Frente') {
        // Interior profundo de la capucha y cordones
        ctx.fillStyle = isVeryDark ? '#0b0c0d' : 'rgba(0,0,0,0.34)';
        ctx.beginPath();
        ctx.moveTo(242, 86);
        cBezierHelper(ctx, 256, 36, 384, 36, 398, 86);
        ctx.quadraticCurveTo(320, 144, 242, 86);
        ctx.fill();

        // Cordones de algodón
        ctx.strokeStyle = isLight ? 'rgba(60,60,60,0.55)' : 'rgba(235,235,235,0.65)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(294, 126);
        ctx.quadraticCurveTo(290, 175, 293, 212);
        ctx.moveTo(346, 126);
        ctx.quadraticCurveTo(350, 175, 347, 212);
        ctx.stroke();

        // Bolsa cangurera frontal con costuras
        ctx.fillStyle = 'rgba(0,0,0,0.07)';
        ctx.beginPath();
        ctx.moveTo(226, 496);
        ctx.lineTo(414, 496);
        ctx.lineTo(446, 578);
        ctx.lineTo(436, 642);
        ctx.lineTo(204, 642);
        ctx.lineTo(194, 578);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = isLight ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.18)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      } else {
        // Capucha caída vista por la espalda
        ctx.fillStyle = colorHex;
        ctx.beginPath();
        ctx.moveTo(236, 86);
        ctx.bezierCurveTo(230, 18, 275, 12, 320, 12);
        ctx.bezierCurveTo(365, 12, 410, 18, 404, 86);
        ctx.quadraticCurveTo(320, 165, 236, 86);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.25)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    } else {
      // Cuello acanalado (Ribbing) e interior del cuello en Frente vs Atrás
      const isWomen = shape.includes('women');
      const nx1 = isWomen ? 256 : 250;
      const nx2 = isWomen ? 384 : 390;

      if (side === 'Frente') {
        // Interior trasero del cuello visible en vista frontal
        ctx.fillStyle = isVeryDark ? '#090a0b' : 'rgba(0,0,0,0.32)';
        ctx.beginPath();
        if (shape.includes('vneck')) {
          ctx.moveTo(nx1, 72);
          ctx.quadraticCurveTo(320, 92, nx2, 72);
          ctx.lineTo(320, 160);
        } else {
          ctx.moveTo(nx1, 72);
          ctx.quadraticCurveTo(320, 92, nx2, 72);
          ctx.quadraticCurveTo(320, 134, nx1, 72);
        }
        ctx.fill();

        // Pequeña etiqueta tejida interior "EL PERRO MALIX"
        ctx.fillStyle = '#626A27';
        ctx.fillRect(306, 84, 28, 10);
        ctx.fillStyle = '#C5CE2B';
        ctx.fillRect(310, 87, 20, 3);

        // Ribete acanalado frontal del cuello
        ctx.strokeStyle = isVeryDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.24)';
        ctx.lineWidth = 11;
        ctx.beginPath();
        if (shape.includes('vneck')) {
          ctx.moveTo(nx1, 74);
          ctx.lineTo(320, 160);
          ctx.lineTo(nx2, 74);
        } else {
          ctx.moveTo(nx1, 74);
          ctx.quadraticCurveTo(320, 136, nx2, 74);
        }
        ctx.stroke();
      } else {
        // Cuello alto vista espalda
        ctx.fillStyle = isVeryDark ? '#090a0b' : 'rgba(0,0,0,0.26)';
        ctx.beginPath();
        ctx.moveTo(nx1, 72);
        ctx.quadraticCurveTo(320, 86, nx2, 72);
        ctx.quadraticCurveTo(320, 98, nx1, 72);
        ctx.fill();

        ctx.strokeStyle = isVeryDark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.22)';
        ctx.lineWidth = 10;
        ctx.beginPath();
        ctx.moveTo(nx1, 74);
        ctx.quadraticCurveTo(320, 100, nx2, 74);
        ctx.stroke();
      }
    }

    // Micro-textura de tejido de algodón (grain sutil para realismo fotográfico)
    const texCanvas = document.createElement('canvas');
    texCanvas.width = 48;
    texCanvas.height = 48;
    const tCtx = texCanvas.getContext('2d');
    const imgData = tCtx.createImageData(48, 48);
    for (let i = 0; i < imgData.data.length; i += 4) {
      const grain = (Math.random() - 0.5) * (shape.includes('sweat') || shape.includes('hoodie') ? 26 : 16);
      imgData.data[i] = grain > 0 ? 255 : 0;
      imgData.data[i + 1] = grain > 0 ? 255 : 0;
      imgData.data[i + 2] = grain > 0 ? 255 : 0;
      imgData.data[i + 3] = Math.abs(grain);
    }
    tCtx.putImageData(imgData, 0, 0);
    const pattern = ctx.createPattern(texCanvas, 'repeat');
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(0, 0, width, height);
    }

    ctx.restore();

    if (!isCancelled) {
      setRenderedSrc(canvas.toDataURL('image/png'));
    }

    return () => {
      isCancelled = true;
    };
  }, [shape, side, colorHex]);

  return (
    <div className="w-full h-full flex items-center justify-center select-none pointer-events-none">
      {renderedSrc && (
        <img
          src={renderedSrc}
          alt={`Vista previa ${side}`}
          className="w-full h-full max-h-[540px] object-contain transition-opacity duration-150"
        />
      )}
    </div>
  );
}

function cBezierHelper(ctx, cp1x, cp1y, cp2x, cp2y, x, y) {
  ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y);
}

// ============================================================================
// 4B. COMPONENTE REUTILIZABLE: GUÍA DE TALLAS DEL CATÁLOGO (CON DIAGRAMA ANCHO/LARGO)
// ============================================================================
function SizeGuideTable({ product, compact = false }) {
  const hasAges = product.sizes.some((s) => Boolean(s.age));

  return (
    <div className="space-y-2.5">
      {/* Encabezado técnico con diagrama visual de Ancho x Largo */}
      <div className="flex items-center justify-between gap-2 bg-[#FAF9F5] p-2.5 rounded-xl border border-gray-200">
        <div className="flex items-center gap-2.5">
          {/* Diagrama mini de medición Ancho / Largo */}
          <svg
            viewBox="0 0 64 64"
            className="w-11 h-11 shrink-0 text-[#626A27]"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M22 10C26 14 38 14 42 10L54 16L60 26L52 31L48 25V54H16V25L12 31L4 26L10 16L22 10Z"
              fill="#626A27"
              fillOpacity="0.12"
              stroke="currentColor"
              strokeWidth="2"
            />
            {/* Flecha ANCHO */}
            <line x1="18" y1="36" x2="46" y2="36" stroke="#986939" strokeWidth="2" />
            <path d="M21 33L17 36L21 39M43 33L47 36L43 39" stroke="#986939" strokeWidth="1.8" />
            {/* Flecha LARGO */}
            <line x1="32" y1="15" x2="32" y2="52" stroke="#626A27" strokeWidth="2" />
            <path d="M29 18L32 14L35 18M29 49L32 53L35 49" stroke="#626A27" strokeWidth="1.8" />
          </svg>

          <div className="text-[11px] leading-tight">
            <span className="font-extrabold text-[#1E2019] block">
              Guía de Tallas · {product.model}
            </span>
            <span className="text-gray-600">
              Tejido: <strong>{product.fabric}</strong> · Peso: <strong>{product.weight}</strong>
            </span>
            <span className="block text-[#626A27] font-bold mt-0.5">
              Imp. Máx: {product.printAreaFront} (Frente/Atrás)
            </span>
          </div>
        </div>
      </div>

      {/* Tabla exacta del catálogo */}
      <div className="overflow-x-auto border border-gray-200 rounded-xl bg-white">
        <table className="w-full text-center border-collapse">
          <thead>
            <tr className="bg-[#626A27] text-white text-[11px] font-extrabold">
              <th className="py-1.5 px-2.5 text-left">TALLA</th>
              {product.sizes.map((s) => (
                <th key={s.label} className="py-1.5 px-2">
                  {s.label}
                </th>
              ))}
            </tr>
            {hasAges && (
              <tr className="bg-[#C5CE2B]/30 text-[#1E2019] text-[10px] font-extrabold border-b border-gray-200">
                <th className="py-1 px-2.5 text-left">EDAD</th>
                {product.sizes.map((s) => (
                  <th key={s.label} className="py-1 px-1.5">
                    {s.age || '-'}
                  </th>
                ))}
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-gray-200 text-[11px]">
            <tr>
              <td className="py-1.5 px-2.5 font-extrabold text-left bg-gray-50 text-[#986939]">
                ANCHO
              </td>
              {product.sizes.map((s) => (
                <td key={s.label} className="py-1.5 px-1.5 font-semibold text-gray-800">
                  {s.width}
                </td>
              ))}
            </tr>
            <tr>
              <td className="py-1.5 px-2.5 font-extrabold text-left bg-gray-50 text-[#626A27]">
                LARGO
              </td>
              {product.sizes.map((s) => (
                <td key={s.label} className="py-1.5 px-1.5 font-semibold text-gray-800">
                  {s.length}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {!compact && (
        <div className="text-[10px] text-gray-500 space-y-0.5 leading-snug">
          <p>
            * El área de impresión representada es el tamaño máximo posible, la proporción puede
            cambiar de acuerdo a la talla.
          </p>
          {product.sizeNote && (
            <p className="font-bold text-[#986939]">* {product.sizeNote}</p>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 5. APLICACIÓN PRINCIPAL "EL PERRO MALIX"
// ============================================================================
export default function App() {
  // --- Navegación principal: 'store' | 'admin' ---
  const getViewFromLocation = () => {
    const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    const params = new URLSearchParams(window.location.search);
    return params.has('admin') || path === '/admin' || path.endsWith('/admin') ? 'admin' : 'store';
  };
  const getStorePath = () => {
    const path = window.location.pathname.replace(/\/+$/, '');
    const basePath = path.endsWith('/admin')
      ? path.slice(0, -'/admin'.length)
      : path;
    return `${basePath || '/'}${basePath && basePath !== '/' ? '/' : ''}`;
  };

  const [activeView, setActiveView] = useState(getViewFromLocation);

  // --- Estado de Usuario Firebase (si está disponible) ---
  const [fbUser, setFbUser] = useState(null);
  const [dbStatus, setDbStatus] = useState('Conectado');

  // --- Configuración editable de la tienda (Admin) ---
  const [storeConfig, setStoreConfig] = useState({
    whatsappNumber: '9991234567',
    markupPercent: 25,
    xxlExtra: 20
  });
  const [publicPrices, setPublicPrices] = useState({});
  const [publicWhatsappNumber, setPublicWhatsappNumber] = useState('');
  const [isPublicStoreDataLoading, setIsPublicStoreDataLoading] = useState(Boolean(supabase));
  const [publicStoreDataError, setPublicStoreDataError] = useState(false);
  const effectiveWhatsappNumber =
    publicWhatsappNumber || storeConfig.whatsappNumber || '9991234567';

  // --- Lista de precios base editable por modelo (Admin) ---
  const [basePrices, setBasePrices] = useState(() => {
    const initial = {};
    CATALOG_PRODUCTS.forEach((p) => {
      initial[p.id] = p.defaultBasePrice;
    });
    return initial;
  });

  // --- Lista de pedidos guardados en Base de Datos ---
  const [orders, setOrders] = useState([]);

  // --- Estado del Diseñador / Tienda ---
  const [leftTab, setLeftTab] = useState('imagenes'); // 'imagenes' | 'texto' | 'productos'
  const [productFilter, setProductFilter] = useState('Todos');
  const [expandedProductGuideId, setExpandedProductGuideId] = useState(null);
  const [showInlineSizeGuide, setShowInlineSizeGuide] = useState(true);
  const [selectedProductId, setSelectedProductId] = useState('C0300');
  const [selectedColorId, setSelectedColorId] = useState('negro');
  const [printSide, setPrintSide] = useState('Frente'); // EXCLUSIVAMENTE 'Frente' o 'Atrás'
  const [selectedSize, setSelectedSize] = useState('M');
  const [quantity, setQuantity] = useState(1);

  // --- Estado del Diseño (Imagen subida + Texto personalizado) ---
  const [uploadedImage, setUploadedImage] = useState(null); // { dataUrl, name, width, height }
  const [isLoadingBrandLogo, setIsLoadingBrandLogo] = useState(false);
  const [imgTransform, setImgTransform] = useState({
    x: 50, // % dentro del área de impresión
    y: 42, // %
    scale: 68, // % del ancho del área
    rotation: 0
  });

  const [customText, setCustomText] = useState('');
  const [textConfig, setTextConfig] = useState({
    fontFamily: "'Barlow Condensed', sans-serif",
    fontStyle: 'italic',
    fontWeight: '800',
    color: '#C5CE2B',
    size: 26,
    x: 50,
    y: 78,
    rotation: 0,
    widthCm: 6,
    heightCm: 1
  });
  const [extraTextLayers, setExtraTextLayers] = useState([]);
  const [activeExtraTextId, setActiveExtraTextId] = useState(null);

  // --- Interacción de arrastre en el área de impresión ---
  const [activeLayer, setActiveLayer] = useState('image'); // 'image' | 'text'
  const [draggingTarget, setDraggingTarget] = useState(null);
  const [centerGuide, setCenterGuide] = useState({ horizontal: false, vertical: false });
  const printAreaRef = useRef(null);
  const imageLayerRef = useRef(null);
  const textLayerRef = useRef(null);
  const extraTextRefs = useRef({});
  const heroStepsRef = useRef(null);
  const fileInputRef = useRef(null);

  // --- Modales y notificaciones (sin alert/confirm nativos) ---
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [cartItems, setCartItems] = useState([]);
  const [isAddingCartItem, setIsAddingCartItem] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerLastName, setCustomerLastName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerWhatsapp, setCustomerWhatsapp] = useState('');
  const [customerNotes, setCustomerNotes] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState({
    street: '',
    exteriorNumber: '',
    interiorNumber: '',
    colony: '',
    postalCode: '',
    state: '',
    city: ''
  });
  const [deliveryService, setDeliveryService] = useState('99-minutos');
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [lastCreatedOrder, setLastCreatedOrder] = useState(null);
  const [toast, setToast] = useState(null);

  useEffect(() => {
    let timeline;

    const animateHeroSteps = () => {
      if (!window.gsap || !heroStepsRef.current) return;

      const steps = heroStepsRef.current.querySelectorAll('[data-hero-step]');
      timeline = window.gsap.timeline({ defaults: { ease: 'power3.out' } });
      timeline.fromTo(
        steps,
        {
          opacity: 0,
          x: '-120vw',
          y: 0,
          scale: 0.96,
          zIndex: 10
        },
        {
          opacity: 1,
          x: 0,
          y: 0,
          scale: 1,
          duration: 1.1,
          stagger: 0.55,
          overwrite: 'auto'
        }
      );
    };

    if (window.gsap) {
      animateHeroSteps();
      return () => timeline?.kill();
    }

    let script = document.querySelector('script[data-gsap-cdn]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.13.0/gsap.min.js';
      script.async = true;
      script.dataset.gsapCdn = 'true';
      document.head.appendChild(script);
    }

    script.addEventListener('load', animateHeroSteps);
    return () => {
      script.removeEventListener('load', animateHeroSteps);
      timeline?.kill();
    };
  }, []);

  // --- Estado del Panel Admin ---
  const [adminUser, setAdminUser] = useState(null);
  const [isAdminAuthLoading, setIsAdminAuthLoading] = useState(Boolean(supabase));
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [isAdminLoginPending, setIsAdminLoginPending] = useState(false);
  const [adminAuthError, setAdminAuthError] = useState('');
  const isAdminAuthenticated = Boolean(adminUser);
  const [adminTab, setAdminTab] = useState('orders'); // 'orders' | 'prices' | 'settings'
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('Todos');
  const [selectedOrderDetail, setSelectedOrderDetail] = useState(null);
  const [draftPrices, setDraftPrices] = useState({});
  const [draftConfig, setDraftConfig] = useState({});

  useEffect(() => {
    const syncViewFromLocation = () => {
      setActiveView(getViewFromLocation());
    };

    window.addEventListener('popstate', syncViewFromLocation);
    return () => window.removeEventListener('popstate', syncViewFromLocation);
  }, []);

  useEffect(() => {
    if (!supabase) return;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setAdminUser(session?.user || null);
      setIsAdminAuthLoading(false);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (isAdminAuthenticated && adminTab === 'prices') {
      setDraftPrices({ ...basePrices });
    }
  }, [basePrices, isAdminAuthenticated, adminTab]);

  useEffect(() => {
    if (isAdminAuthenticated && adminTab === 'settings') {
      setDraftConfig({ ...storeConfig });
    }
  }, [storeConfig, isAdminAuthenticated, adminTab]);

  const showNotification = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const loadPublicStoreData = async () => {
    if (!supabase) {
      setIsPublicStoreDataLoading(false);
      setPublicStoreDataError(false);
      return true;
    }

    setIsPublicStoreDataLoading(true);
    setPublicStoreDataError(false);
    try {
      const publicData = await supabaseGetPublicStoreData();
      if (publicData) {
        setPublicPrices(publicData.prices);
        setPublicWhatsappNumber(publicData.whatsappNumber);
      }
      return true;
    } catch (error) {
      console.error('Error cargando precios e información públicos desde Supabase:', error);
      setPublicStoreDataError(true);
      showNotification(
        'No se pudieron cargar los precios o el WhatsApp públicos. Revisa las políticas de lectura de public_prices y public_store_info.',
        'error'
      );
      return false;
    } finally {
      setIsPublicStoreDataLoading(false);
    }
  };

  useEffect(() => {
    loadPublicStoreData();
  }, []);

  // ==========================================================================
  // 6. SINCRONIZACIÓN DE BASE DE DATOS (FIRESTORE + INDEXEDDB FALLBACK)
  // ==========================================================================
  useEffect(() => {
    if (!hasFirebase || !auth) return;
    const initAuth = async () => {
      try {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          await signInWithCustomToken(auth, __initial_auth_token);
        } else {
          await signInAnonymously(auth);
        }
      } catch (e) {
        console.warn('Fallback a modo local:', e);
      }
    };
    initAuth();
    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
    });
    return () => unsub();
  }, []);

  // Cargar datos iniciales desde IndexedDB y suscribirse a Firestore si existe
  useEffect(() => {
    let unsubOrders = null;
    let unsubSettings = null;
    let supabaseOrdersChannel = null;
    let supabaseSettingsChannel = null;

    const loadLocalData = async () => {
      try {
        const localOrders = await idbGetAllOrders();
        localOrders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        setOrders(localOrders);

        const savedPrices = await idbGetSetting('basePrices');
        if (savedPrices) {
          setBasePrices((prev) => ({ ...prev, ...savedPrices }));
        }

        const savedConfig = await idbGetSetting('storeConfig');
        if (savedConfig) {
          setStoreConfig((prev) => ({ ...prev, ...stripAdminPin(savedConfig) }));
          if (Object.prototype.hasOwnProperty.call(savedConfig, 'adminPin')) {
            await idbSaveSetting('storeConfig', stripAdminPin(savedConfig));
          }
        }
      } catch (err) {
        console.error('Error leyendo IndexedDB:', err);
      }
    };

    loadLocalData();

    const loadSupabaseData = async () => {
      if (!supabase || !adminUser) return;
      try {
        const settings = await supabaseGetSettings();
        if (settings?.basePrices) {
          setBasePrices((prev) => ({ ...prev, ...settings.basePrices }));
          await idbSaveSetting('basePrices', settings.basePrices);
        }
        if (settings?.storeConfig) {
          const safeConfig = stripAdminPin(settings.storeConfig);
          setStoreConfig((prev) => ({ ...prev, ...safeConfig }));
          await idbSaveSetting('storeConfig', safeConfig);
          if (Object.prototype.hasOwnProperty.call(settings.storeConfig, 'adminPin')) {
            await supabaseSaveSetting('storeConfig', safeConfig);
          }
        }

        if (!settings?.basePrices) {
          const localPrices = await idbGetSetting('basePrices');
          if (localPrices) await supabaseSaveSetting('basePrices', localPrices);
        }
        if (!settings?.storeConfig) {
          const localConfig = await idbGetSetting('storeConfig');
          if (localConfig) {
            const safeConfig = stripAdminPin(localConfig);
            await supabaseSaveSetting('storeConfig', safeConfig);
          }
        }

        const cloudOrders = await supabaseGetOrders();
        const cloudOrderIds = new Set((cloudOrders || []).map((order) => order.id));
        const localOrders = await idbGetAllOrders();
        for (const localOrder of localOrders) {
          if (!cloudOrderIds.has(localOrder.id)) {
            await supabaseSaveOrder(localOrder);
          }
        }

        const syncedOrders = await supabaseGetOrders();
        if (syncedOrders) {
          setOrders(syncedOrders);
          setDbStatus('Supabase Activa');
        }
      } catch (error) {
        console.warn('Supabase no disponible; usando datos locales:', error);
      }
    };

    if (adminUser) loadSupabaseData();

    if (supabase && adminUser) {
      supabaseSettingsChannel = supabase
        .channel('store-settings-live')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'store_settings' },
          async () => {
            try {
              const settings = await supabaseGetSettings();
              if (settings?.basePrices) setBasePrices((prev) => ({ ...prev, ...settings.basePrices }));
              if (settings?.storeConfig) {
                const safeConfig = stripAdminPin(settings.storeConfig);
                setStoreConfig((prev) => ({ ...prev, ...safeConfig }));
                if (Object.prototype.hasOwnProperty.call(settings.storeConfig, 'adminPin')) {
                  await supabaseSaveSetting('storeConfig', safeConfig);
                }
              }
            } catch (error) {
              console.warn('No se pudo sincronizar configuración desde Supabase:', error);
            }
          }
        )
        .subscribe();

      supabaseOrdersChannel = supabase
        .channel('orders-live')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'orders' },
          async () => {
            try {
              const cloudOrders = await supabaseGetOrders();
              if (cloudOrders) setOrders(cloudOrders);
            } catch (error) {
              console.warn('No se pudieron sincronizar pedidos desde Supabase:', error);
            }
          }
        )
        .subscribe();
    }

    if (hasFirebase && db && fbUser) {
      setDbStatus('Nube + Local Activa');
      const ordersCol = collection(db, 'artifacts', appId, 'public', 'data', 'malix_orders');
      unsubOrders = onSnapshot(
        ordersCol,
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
          if (list.length > 0) {
            setOrders(list);
          }
        },
        (err) => console.warn('Error leyendo pedidos Firestore:', err)
      );

      const settingsCol = collection(db, 'artifacts', appId, 'public', 'data', 'malix_settings');
      unsubSettings = onSnapshot(
        settingsCol,
        (snap) => {
          snap.docs.forEach((d) => {
            if (d.id === 'prices') {
              setBasePrices((prev) => ({ ...prev, ...d.data() }));
            }
            if (d.id === 'config') {
              setStoreConfig((prev) => ({ ...prev, ...stripAdminPin(d.data()) }));
            }
          });
        },
        (err) => console.warn('Error leyendo configuración Firestore:', err)
      );
    }

    return () => {
      if (unsubOrders) unsubOrders();
      if (unsubSettings) unsubSettings();
      if (supabaseOrdersChannel) supabase.removeChannel(supabaseOrdersChannel);
      if (supabaseSettingsChannel) supabase.removeChannel(supabaseSettingsChannel);
    };
  }, [fbUser, adminUser]);

  // ==========================================================================
  // 7. CÁLCULOS DERIVADOS DEL PRODUCTO, COLORES Y PRECIOS
  // ==========================================================================
  const selectedProduct = useMemo(
    () => CATALOG_PRODUCTS.find((p) => p.id === selectedProductId) || CATALOG_PRODUCTS[0],
    [selectedProductId]
  );

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (!customText.trim()) return;
      const areaRect = printAreaRef.current?.getBoundingClientRect();
      if (!areaRect || areaRect.width <= 0 || areaRect.height <= 0) return;

      const metrics = getTextGlyphMetrics(
        customText,
        textConfig.fontStyle,
        textConfig.fontWeight,
        textConfig.size,
        textConfig.fontFamily
      );
      const widthCm = (metrics.width / areaRect.width) * selectedProduct.printRatio.w;
      const heightCm = (metrics.height / areaRect.height) * selectedProduct.printRatio.h;
      setTextConfig((prev) => {
        if (
          Math.abs(prev.widthCm - widthCm) < 0.05 &&
          Math.abs(prev.heightCm - heightCm) < 0.05
        ) {
          return prev;
        }
        return { ...prev, widthCm, heightCm };
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [
    customText,
    textConfig.fontFamily,
    textConfig.fontStyle,
    textConfig.fontWeight,
    textConfig.size,
    selectedProduct
  ]);

  const availableColors = useMemo(() => {
    if (selectedProduct.isNeon) {
      return [...STANDARD_COLORS, ...NEON_EXTRA_COLORS];
    }
    return STANDARD_COLORS;
  }, [selectedProduct]);

  const selectedColor = useMemo(() => {
    return (
      availableColors.find((c) => c.id === selectedColorId) ||
      availableColors[1] ||
      availableColors[0]
    );
  }, [availableColors, selectedColorId]);

  // Asegurar que la talla seleccionada exista en el producto activo
  useEffect(() => {
    const sizeExists = selectedProduct.sizes.some((s) => s.label === selectedSize);
    if (!sizeExists && selectedProduct.sizes.length > 0) {
      const defaultM = selectedProduct.sizes.find((s) => s.label.startsWith('M'));
      setSelectedSize(defaultM ? defaultM.label : selectedProduct.sizes[0].label);
    }
  }, [selectedProduct, selectedSize]);

  // Cálculo de precios: Base + 25% margen + $20.00 extra si es XXL / 2XL
  const pricing = useMemo(() => {
    const base = Number(basePrices[selectedProduct.id] ?? selectedProduct.defaultBasePrice);
    const markupMultiplier = 1 + Number(storeConfig.markupPercent || 25) / 100;
    const publishedPrice = publicPrices[selectedProduct.id];
    const publicUnitBase = publishedPrice?.publicPrice ?? Math.round(base * markupMultiplier);
    const isXXL = selectedSize.toUpperCase().includes('XXL') || selectedSize.toUpperCase().includes('2XL');
    const hasPublishedXXLPrice =
      publishedPrice?.xxlPrice != null && Number.isFinite(publishedPrice.xxlPrice);
    const xxlSurcharge = isXXL
      ? hasPublishedXXLPrice
        ? publishedPrice.xxlPrice - publicUnitBase
        : Number(storeConfig.xxlExtra || 20)
      : 0;
    const finalUnitPrice =
      isXXL && hasPublishedXXLPrice ? publishedPrice.xxlPrice : publicUnitBase + xxlSurcharge;
    const total = finalUnitPrice * quantity;

    return {
      base,
      publicUnitBase,
      isXXL,
      xxlSurcharge,
      finalUnitPrice,
      total
    };
  }, [basePrices, publicPrices, selectedProduct, storeConfig, selectedSize, quantity]);

  const imageWidthCm = (imgTransform.scale / 100) * selectedProduct.printRatio.w;
  const imageHeightCm =
    uploadedImage?.width > 0
      ? imageWidthCm * (uploadedImage.height / uploadedImage.width)
      : 0;

  // Filtrado de productos en pestaña izquierda
  const filteredProducts = useMemo(() => {
    return CATALOG_PRODUCTS.filter((p) => {
      if (productFilter === 'Todos') return true;
      if (productFilter === 'Unisex') return p.cut === 'Unisex' && p.category === 'PLAYERA';
      if (productFilter === 'Mujer') return p.cut === 'Mujer';
      if (productFilter === 'Infantil') return ['Juvenil', 'Niños', 'Bebés'].includes(p.cut);
      if (productFilter === 'Sudaderas') return p.category === 'SUDADERA';
      if (productFilter === 'Alta Calidad') return p.quality === 'Alta';
      return true;
    });
  }, [productFilter]);

  // ==========================================================================
  // 8. MANEJO DE SUBIDA DE IMAGEN Y ARRASTRE EN EL VISOR
  // ==========================================================================
  const handleImageFile = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showNotification('Por favor selecciona un archivo de imagen válido (PNG o JPG).', 'error');
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target.result;
      const img = new Image();
      img.onload = () => {
        setUploadedImage({
          dataUrl,
          name: file.name,
          width: img.width,
          height: img.height
        });
        setActiveLayer('image');
        setImgTransform({ x: 50, y: 42, scale: 68, rotation: 0 });
        showNotification(`Imagen "${file.name}" cargada en alta resolución.`);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const file = e.dataTransfer?.files?.[0];
    if (file) handleImageFile(file);
  };

  const handleAddExtraText = () => {
    const id = `text-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setExtraTextLayers((prev) => [
      ...prev,
      {
        id,
        text: 'Texto adicional',
        config: {
          ...textConfig,
          x: 50,
          y: 62,
          size: Math.max(14, textConfig.size - 4),
          widthCm: 5,
          heightCm: 1
        }
      }
    ]);
    setActiveExtraTextId(id);
    setActiveLayer('text');
  };

  const updateExtraText = (id, updates) => {
    setExtraTextLayers((prev) =>
      prev.map((layer) =>
        layer.id === id
          ? {
              ...layer,
              ...updates,
              config:
                updates.config !== undefined
                  ? { ...layer.config, ...updates.config }
                  : layer.config
            }
          : layer
      )
    );
  };

  const handleUseBrandLogo = async () => {
    setIsLoadingBrandLogo(true);
    try {
      const response = await fetch(logo2026);
      if (!response.ok) {
        throw new Error(`No se pudo cargar el logo (${response.status})`);
      }
      const blob = await response.blob();
      const sourceUrl = URL.createObjectURL(blob);
      const croppedUrl = await new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const context = canvas.getContext('2d');
          context.drawImage(image, 0, 0);
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
          let left = canvas.width;
          let top = canvas.height;
          let right = -1;
          let bottom = -1;

          for (let y = 0; y < canvas.height; y += 1) {
            for (let x = 0; x < canvas.width; x += 1) {
              const alpha = pixels.data[(y * canvas.width + x) * 4 + 3];
              if (alpha > 0) {
                left = Math.min(left, x);
                top = Math.min(top, y);
                right = Math.max(right, x);
                bottom = Math.max(bottom, y);
              }
            }
          }

          if (right < left || bottom < top) {
            resolve(sourceUrl);
            return;
          }

          const width = right - left + 1;
          const height = bottom - top + 1;
          const croppedCanvas = document.createElement('canvas');
          croppedCanvas.width = width;
          croppedCanvas.height = height;
          croppedCanvas.getContext('2d').drawImage(
            canvas,
            left,
            top,
            width,
            height,
            0,
            0,
            width,
            height
          );
          resolve(croppedCanvas.toDataURL('image/png'));
        };
        image.onerror = reject;
        image.src = sourceUrl;
      });
      URL.revokeObjectURL(sourceUrl);
      const croppedResponse = await fetch(croppedUrl);
      const croppedBlob = await croppedResponse.blob();
      const logoFile = new File([croppedBlob], 'Logo 2026.png', {
        type: 'image/png'
      });
      handleImageFile(logoFile);
    } catch (error) {
      console.error('Error al cargar el logo de la marca:', error);
      showNotification('No se pudo cargar el logo. Intenta nuevamente.', 'error');
    } finally {
      setIsLoadingBrandLogo(false);
    }
  };

  // Arrastre de capas (imagen o texto) dentro del área punteada de impresión
  const handlePointerDown = (e, target) => {
    e.stopPropagation();
    setActiveLayer(target);
    setDraggingTarget(target);
    setCenterGuide({ horizontal: false, vertical: false });
  };

  const handleTextWidthCmChange = (value) => {
    const targetWidthCm = Math.max(
      0.5,
      Math.min(selectedProduct.printRatio.w, Number(value) || 0.5)
    );
    const areaRect = printAreaRef.current?.getBoundingClientRect();
    const glyphMetrics = getTextGlyphMetrics(
      customText,
      textConfig.fontStyle,
      textConfig.fontWeight,
      textConfig.size,
      textConfig.fontFamily
    );
    const currentWidthCm =
      areaRect && areaRect.width > 0
        ? (glyphMetrics.width / areaRect.width) * selectedProduct.printRatio.w
        : textConfig.widthCm;
    const nextSize =
      currentWidthCm > 0
        ? textConfig.size * (targetWidthCm / currentWidthCm)
        : textConfig.size;

    setTextConfig((prev) => ({
      ...prev,
      size: Math.max(1, nextSize),
      widthCm: targetWidthCm
    }));
  };

  useEffect(() => {
    if (!draggingTarget) return;

    const handlePointerMove = (e) => {
      if (!printAreaRef.current) return;
      const rect = printAreaRef.current.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;

      const rawRelX = ((clientX - rect.left) / rect.width) * 100;
      const rawRelY = ((clientY - rect.top) / rect.height) * 100;
      const relX = Math.max(5, Math.min(95, rawRelX));
      const relY = Math.max(5, Math.min(95, rawRelY));
      const isHorizontallyCentered = Math.abs(rawRelX - 50) <= 2;
      const isVerticallyCentered = Math.abs(rawRelY - 50) <= 2;
      const x = isHorizontallyCentered ? 50 : Math.round(relX);
      const y = isVerticallyCentered ? 50 : Math.round(relY);

      setCenterGuide({
        horizontal: isVerticallyCentered,
        vertical: isHorizontallyCentered
      });

      if (draggingTarget === 'image') {
        setImgTransform((prev) => ({ ...prev, x, y }));
      } else if (draggingTarget === 'text') {
        if (activeExtraTextId) {
          updateExtraText(activeExtraTextId, { config: { x, y } });
        } else {
          setTextConfig((prev) => ({ ...prev, x, y }));
        }
      }
    };

    const handlePointerUp = () => {
      setDraggingTarget(null);
      setCenterGuide({ horizontal: false, vertical: false });
    };

    window.addEventListener('mousemove', handlePointerMove);
    window.addEventListener('mouseup', handlePointerUp);
    window.addEventListener('touchmove', handlePointerMove, { passive: false });
    window.addEventListener('touchend', handlePointerUp);

    return () => {
      window.removeEventListener('mousemove', handlePointerMove);
      window.removeEventListener('mouseup', handlePointerUp);
      window.removeEventListener('touchmove', handlePointerMove);
      window.removeEventListener('touchend', handlePointerUp);
    };
  }, [draggingTarget, activeExtraTextId]);

  // ==========================================================================
  // 9. GENERACIÓN DE ARTE LIMPIO SIN PLAYERA (PNG TRANSPARENTE PARA IMPRESIÓN)
  // ==========================================================================
  const generateCleanPrintArtwork = async () => {
    const ratio = selectedProduct.printRatio || { w: 40, h: 50 };
    const dpi = 300;
    const previewRect = printAreaRef.current?.getBoundingClientRect();
    if (!previewRect || previewRect.width <= 0) {
      throw new Error('No se pudo medir el área de impresión del personalizador.');
    }

    const getElementBounds = (element, type, textValue = customText, textCfg = textConfig) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      let width = rect.width;
      let height = rect.height;

      if (type === 'text') {
        const metrics = getTextGlyphMetrics(
          textValue,
          textCfg.fontStyle,
          textCfg.fontWeight,
          textCfg.size,
          textCfg.fontFamily
        );
        const angle = (textCfg.rotation * Math.PI) / 180;
        width =
          Math.abs(metrics.width * Math.cos(angle)) +
          Math.abs(metrics.height * Math.sin(angle));
        height =
          Math.abs(metrics.width * Math.sin(angle)) +
          Math.abs(metrics.height * Math.cos(angle));
      }

      return {
        left: centerX - width / 2,
        top: centerY - height / 2,
        right: centerX + width / 2,
        bottom: centerY + height / 2,
        centerX,
        centerY,
        width,
        height
      };
    };

    const imageBounds = uploadedImage
      ? getElementBounds(imageLayerRef.current, 'image')
      : null;
    const textElements = [
      customText.trim()
        ? {
            text: customText,
            config: textConfig,
            element: textLayerRef.current
          }
        : null,
      ...extraTextLayers
        .filter((layer) => layer.text.trim())
        .map((layer) => ({
          text: layer.text,
          config: layer.config,
          element: extraTextRefs.current[layer.id]
        }))
    ].filter(Boolean);
    const textBoundsList = textElements.map((item) =>
      getElementBounds(item.element, 'text', item.text, item.config)
    );
    const elementBounds = [imageBounds, ...textBoundsList].filter(Boolean);
    if (elementBounds.length === 0) {
      throw new Error('No hay elementos visibles para generar el PNG.');
    }

    const designBounds = {
      left: Math.min(...elementBounds.map((b) => b.left)),
      top: Math.min(...elementBounds.map((b) => b.top)),
      right: Math.max(...elementBounds.map((b) => b.right)),
      bottom: Math.max(...elementBounds.map((b) => b.bottom))
    };
    const visibleBounds = {
      left: Math.max(designBounds.left, previewRect.left),
      top: Math.max(designBounds.top, previewRect.top),
      right: Math.min(designBounds.right, previewRect.right),
      bottom: Math.min(designBounds.bottom, previewRect.bottom)
    };
    const visibleWidth = Math.max(1, visibleBounds.right - visibleBounds.left);
    const visibleHeight = Math.max(1, visibleBounds.bottom - visibleBounds.top);
    const designWidthCm = (visibleWidth / previewRect.width) * ratio.w;
    const designHeightCm = (visibleHeight / previewRect.height) * ratio.h;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round((designWidthCm / 2.54) * dpi));
    canvas.height = Math.max(1, Math.round((designHeightCm / 2.54) * dpi));
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const outputScaleX = canvas.width / visibleWidth;
    const outputScaleY = canvas.height / visibleHeight;
    const previewToCanvasScale = (ratio.w / 2.54) * dpi / previewRect.width;

    const getCanvasCenter = (bounds) => ({
      x: (bounds.centerX - visibleBounds.left) * outputScaleX,
      y: (bounds.centerY - visibleBounds.top) * outputScaleY
    });

    // 1. Dibujar imagen subida si existe
    if (uploadedImage?.dataUrl && imageBounds) {
      await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const drawW = (imgTransform.scale / 100) * previewRect.width * previewToCanvasScale;
          const aspect = img.height / img.width;
          const drawH = drawW * aspect;
          const previewCenter = getCanvasCenter(imageBounds);

          ctx.save();
          ctx.translate(previewCenter.x, previewCenter.y);
          ctx.rotate((imgTransform.rotation * Math.PI) / 180);
          ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
          ctx.restore();
          resolve();
        };
        img.onerror = () => resolve();
        img.src = uploadedImage.dataUrl;
      });
    }

    // 2. Dibujar todos los textos personalizados
    for (let index = 0; index < textElements.length; index += 1) {
      const textItem = textElements[index];
      const textBounds = textBoundsList[index];
      if (!textBounds) continue;

      const previewCenter = getCanvasCenter(textBounds);
      const scaledFontSize = Math.round(textItem.config.size * previewToCanvasScale);
      const fontFamilyName = textItem.config.fontFamily
        .split(',')[0]
        .trim()
        .replace(/^['"]|['"]$/g, '');

      if (document.fonts?.load) {
        await document.fonts.load(
          `${textItem.config.fontStyle} ${textItem.config.fontWeight} ${scaledFontSize}px "${fontFamilyName}"`
        );
      }

      ctx.save();
      ctx.translate(previewCenter.x, previewCenter.y);
      ctx.rotate((textItem.config.rotation * Math.PI) / 180);

      const lines = textItem.text.split('\n');
      const lineHeight = scaledFontSize * 1.15;
      const glyphMetrics = getTextGlyphMetrics(
        textItem.text,
        textItem.config.fontStyle,
        textItem.config.fontWeight,
        scaledFontSize,
        textItem.config.fontFamily
      );
      const naturalWidth = glyphMetrics.width;
      const naturalHeight = glyphMetrics.height;
      const textCanvas = document.createElement('canvas');
      textCanvas.width = Math.ceil(naturalWidth + 200);
      textCanvas.height = Math.ceil(naturalHeight + 200);
      const textCtx = textCanvas.getContext('2d');
      textCtx.font = `${textItem.config.fontStyle} ${textItem.config.fontWeight} ${scaledFontSize}px ${textItem.config.fontFamily}`;
      textCtx.fillStyle = textItem.config.color;
      textCtx.textAlign = 'left';
      textCtx.textBaseline = 'alphabetic';

      const firstMetrics = textCtx.measureText(lines[0]);
      const baselineY = 100 + firstMetrics.actualBoundingBoxAscent;
      lines.forEach((line, lineIndex) => {
        textCtx.fillText(line, 100, baselineY + lineIndex * lineHeight);
      });

      const textPixels = textCtx.getImageData(0, 0, textCanvas.width, textCanvas.height).data;
      let cropLeft = textCanvas.width;
      let cropTop = textCanvas.height;
      let cropRight = -1;
      let cropBottom = -1;
      for (let y = 0; y < textCanvas.height; y += 1) {
        for (let x = 0; x < textCanvas.width; x += 1) {
          const alpha = textPixels[(y * textCanvas.width + x) * 4 + 3];
          if (alpha > 0) {
            cropLeft = Math.min(cropLeft, x);
            cropTop = Math.min(cropTop, y);
            cropRight = Math.max(cropRight, x);
            cropBottom = Math.max(cropBottom, y);
          }
        }
      }

      const cropWidth = cropRight - cropLeft + 1;
      const cropHeight = cropBottom - cropTop + 1;
      ctx.drawImage(
        textCanvas,
        cropLeft,
        cropTop,
        cropWidth,
        cropHeight,
        -naturalWidth / 2,
        -naturalHeight / 2,
        naturalWidth,
        naturalHeight
      );
      ctx.restore();
    }

    const pngDataUrl = addPngDpi(canvas.toDataURL('image/png'), dpi);
    return {
      dataUrl: pngDataUrl,
      widthPx: canvas.width,
      heightPx: canvas.height,
      dpi,
      designWidthCm,
      designHeightCm
    };
  };

  // ==========================================================================
  // 10. CONFIRMACIÓN DE PEDIDO (GUARDAR EN BD + ABRIR WHATSAPP)
  // ==========================================================================
  const handleAddCurrentItem = async () => {
    if (supabase && (isPublicStoreDataLoading || publicStoreDataError)) {
      showNotification('Espera a que se carguen los precios públicos antes de crear el pedido.', 'error');
      return false;
    }

    const hasExtraText = extraTextLayers.some((layer) => layer.text.trim());
    if (!uploadedImage && !customText.trim() && !hasExtraText) {
      showNotification('Sube una imagen o agrega un texto antes de añadir la prenda.', 'error');
      return false;
    }

    setIsAddingCartItem(true);
    try {
      const artwork = await generateCleanPrintArtwork();
      const cartItem = {
        id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        productId: selectedProduct.id,
        productModel: selectedProduct.model,
        productName: selectedProduct.name,
        productCut: selectedProduct.cut,
        productComposition: selectedProduct.composition,
        colorId: selectedColor.id,
        colorName: selectedColor.name,
        colorHex: selectedColor.hex,
        size: selectedSize,
        quantity,
        printSide,
        printAreaMax:
          printSide === 'Frente'
            ? selectedProduct.printAreaFront
            : selectedProduct.printAreaBack,
        printWidthCm: selectedProduct.printRatio.w,
        printHeightCm: selectedProduct.printRatio.h,
        designWidthCm: artwork.designWidthCm,
        designHeightCm: artwork.designHeightCm,
        imageWidthCm: uploadedImage ? imageWidthCm : null,
        imageHeightCm: uploadedImage ? imageHeightCm : null,
        textWidthCm: customText.trim() ? textConfig.widthCm : null,
        textHeightCm: customText.trim() ? textConfig.heightCm : null,
        pngWidthPx: artwork.widthPx,
        pngHeightPx: artwork.heightPx,
        pngDpi: artwork.dpi,
        basePrice: pricing.base,
        unitPrice: pricing.finalUnitPrice,
        xxlSurcharge: pricing.xxlSurcharge,
        productTotal: pricing.total,
        originalImageDataUrl: uploadedImage ? uploadedImage.dataUrl : null,
        originalImageName: uploadedImage ? uploadedImage.name : null,
        cleanPrintDataUrl: artwork.dataUrl,
        customText: customText.trim(),
        textFont: customText.trim() ? textConfig.fontFamily : null,
        textColor: customText.trim() ? textConfig.color : null,
        extraTextLayers,
        designSnapshot: {
          uploadedImage,
          imgTransform: { ...imgTransform },
          customText,
          textConfig: { ...textConfig },
          extraTextLayers,
          printSide
        }
      };

      setCartItems((prev) => [...prev, cartItem]);
      showNotification(`${selectedProduct.model} añadido al pedido.`);
      return true;
    } catch (error) {
      console.error('Error al añadir prenda al pedido:', error);
      showNotification('No se pudo añadir la prenda. Intenta nuevamente.', 'error');
      return false;
    } finally {
      setIsAddingCartItem(false);
    }
  };

  const handleEditCartItem = (item) => {
    const snapshot = item.designSnapshot;
    if (!snapshot) return;

    setSelectedProductId(item.productId);
    setSelectedColorId(item.colorId || 'negro');
    setSelectedSize(item.size);
    setQuantity(item.quantity);
    setPrintSide(item.printSide);
    setUploadedImage(snapshot.uploadedImage);
    setImgTransform(snapshot.imgTransform);
    setCustomText(snapshot.customText);
    setTextConfig(snapshot.textConfig);
    setExtraTextLayers(snapshot.extraTextLayers || []);
    setCartItems((prev) => prev.filter((cartItem) => cartItem.id !== item.id));
    setShowCheckoutModal(false);
    showNotification('Prenda cargada para editar el diseño.');
  };

  const handleOpenCheckout = async () => {
    if (supabase && (isPublicStoreDataLoading || publicStoreDataError)) {
      showNotification('No es posible continuar hasta cargar los precios públicos.', 'error');
      return;
    }

    if (cartItems.length === 0) {
      const hasExtraText = extraTextLayers.some((layer) => layer.text.trim());
      if (!uploadedImage && !customText.trim() && !hasExtraText) {
        showNotification(
          'Sube una imagen o agrega un texto antes de confirmar tu pedido.',
          'error'
        );
        return;
      }
      if (!(await handleAddCurrentItem())) return;
    }
    setShowCheckoutModal(true);
  };

  const handleConfirmOrderAndWhatsApp = async (e) => {
    e.preventDefault();
    if (supabase && (isPublicStoreDataLoading || publicStoreDataError)) {
      showNotification('No es posible enviar el pedido sin los precios públicos.', 'error');
      return;
    }

    setIsSubmittingOrder(true);

    try {
      if (cartItems.length === 0) {
        throw new Error('El pedido no contiene prendas.');
      }

      const folio = `MALIX-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

      const selectedDeliveryService =
        DELIVERY_SERVICES.find((service) => service.id === deliveryService) ||
        DELIVERY_SERVICES[0];
      const cartProductTotal = cartItems.reduce(
        (sum, item) => sum + Number(item.productTotal || 0),
        0
      );
      const checkoutTotal = cartProductTotal + selectedDeliveryService.price;
      const firstItem = cartItems[0];

      const orderRecord = {
        id: folio,
        folio,
        createdAt: new Date().toISOString(),
        status: 'Pendiente de pago',
        customerName: `${customerName.trim()} ${customerLastName.trim()}`.trim() || 'Cliente Web',
        customerLastName: customerLastName.trim(),
        customerPhone: customerPhone.trim() || 'No proporcionado',
        customerWhatsapp: customerWhatsapp.trim() || 'No proporcionado',
        deliveryAddress: { ...deliveryAddress },
        deliveryService: selectedDeliveryService.name,
        deliveryDays: selectedDeliveryService.days,
        deliveryCost: selectedDeliveryService.price,
        customerNotes: customerNotes.trim(),
        items: cartItems,
        productModel: firstItem.productModel,
        productName: firstItem.productName,
        productCut: firstItem.productCut,
        productComposition: firstItem.productComposition,
        colorName: firstItem.colorName,
        colorHex: firstItem.colorHex,
        size: firstItem.size,
        printSide: firstItem.printSide,
        printAreaMax: firstItem.printAreaMax,
        printWidthCm: firstItem.printWidthCm,
        printHeightCm: firstItem.printHeightCm,
        designWidthCm: firstItem.designWidthCm,
        designHeightCm: firstItem.designHeightCm,
        imageWidthCm: firstItem.imageWidthCm,
        imageHeightCm: firstItem.imageHeightCm,
        textWidthCm: firstItem.textWidthCm,
        textHeightCm: firstItem.textHeightCm,
        pngWidthPx: firstItem.pngWidthPx,
        pngHeightPx: firstItem.pngHeightPx,
        pngDpi: firstItem.pngDpi,
        quantity: cartItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
        basePrice: firstItem.basePrice,
        unitPrice: firstItem.unitPrice,
        xxlSurcharge: firstItem.xxlSurcharge,
        productTotal: cartProductTotal,
        totalPrice: checkoutTotal,
        // Archivos limpios SIN playera para producción en Admin:
        originalImageDataUrl: firstItem.originalImageDataUrl,
        originalImageName: firstItem.originalImageName,
        cleanPrintDataUrl: firstItem.cleanPrintDataUrl,
        customText: firstItem.customText,
        textFont: firstItem.textFont,
        textColor: firstItem.textColor
      };

      // 1. Guardar siempre en IndexedDB local (soporta imágenes pesadas en alta resolución)
      await idbSaveOrder(orderRecord);

      // 2. Sincronizar el pedido con Supabase
      if (supabase) {
        try {
          await supabaseSaveOrder(orderRecord);
          setDbStatus('Supabase Activa');
        } catch (supabaseError) {
          console.warn('Pedido guardado localmente; Supabase no disponible:', supabaseError);
        }
      }

      // 3. Compatibilidad temporal con Firestore
      if (hasFirebase && db && fbUser) {
        try {
          const payloadSize = JSON.stringify(orderRecord).length;
          const firestoreDoc =
            payloadSize < 850000
              ? orderRecord
              : {
                  ...orderRecord,
                  originalImageDataUrl: null, // Evitar límite de 1MB de Firestore si es muy pesado; queda en IndexedDB
                    cleanPrintDataUrl: null,
                    items: orderRecord.items.map(
                      ({ designSnapshot, originalImageDataUrl, cleanPrintDataUrl, ...item }) => ({
                        ...item,
                        hasLocalArtwork: Boolean(cleanPrintDataUrl)
                      })
                    ),
                  hasLocalHighRes: true
                };
          await setDoc(
            doc(db, 'artifacts', appId, 'public', 'data', 'malix_orders', folio),
            firestoreDoc
          );
        } catch (fbErr) {
          console.warn('Guardado localmente en IndexedDB; sincronización nube omitida:', fbErr);
        }
      }

      setOrders((prev) => [orderRecord, ...prev]);
      setLastCreatedOrder(orderRecord);

      // 3. Construir mensaje estructurado de WhatsApp para confirmar pedido y pago
      const cleanPhone = String(effectiveWhatsappNumber).replace(/\D/g, '');
      const waPhone = cleanPhone.length === 10 ? `52${cleanPhone}` : cleanPhone;

      const messageLines = [
        `🐾 *NUEVO PEDIDO - EL PERRO MALIX*`,
        `📋 *Folio:* ${folio}`,
        `👤 *Cliente:* ${orderRecord.customerName}`,
        `📞 *Teléfono:* ${orderRecord.customerPhone}`,
        `💬 *WhatsApp:* ${orderRecord.customerWhatsapp}`,
        ...cartItems.flatMap((item, index) => [
          ``,
          `👕 *Prenda ${index + 1}:* ${item.productModel} - ${item.productName}`,
          `🎨 *Color:* ${item.colorName}`,
          `📏 *Talla:* ${item.size}`,
          `🔢 *Cantidad:* ${item.quantity} pza(s)`,
          `🖨️ *Posición:* ${item.printSide} (Solo 1 cara)`,
          `📐 *Área:* ${item.printWidthCm} × ${item.printHeightCm} cm`,
          `📐 *Diseño:* ${item.designWidthCm.toFixed(1)} × ${item.designHeightCm.toFixed(1)} cm`,
          item.customText ? `✍️ *Texto:* "${item.customText}"` : null,
          ...(item.extraTextLayers || []).map(
            (layer, extraIndex) =>
              `✍️ *Texto adicional ${extraIndex + 1}:* "${layer.text}"`
          ),
          `💰 *Subtotal:* $${item.productTotal.toFixed(2)} MXN`
        ]),
        `🚚 *Entrega:* ${selectedDeliveryService.name} (${selectedDeliveryService.days})`,
        `📍 *Dirección:* ${deliveryAddress.street} ${deliveryAddress.exteriorNumber}${deliveryAddress.interiorNumber ? ` Int. ${deliveryAddress.interiorNumber}` : ''}, ${deliveryAddress.colony}, C.P. ${deliveryAddress.postalCode}, ${deliveryAddress.city}, ${deliveryAddress.state}`,
        `💰 *Productos:* $${cartProductTotal.toFixed(2)} MXN`,
        `🚚 *Envío:* $${selectedDeliveryService.price.toFixed(2)} MXN`,
        `💰 *Total a pagar:* $${checkoutTotal.toFixed(2)} MXN`,
        customerNotes.trim() ? `📝 *Notas:* ${customerNotes.trim()}` : null,
        ``,
        `Hola, acabo de registrar mi diseño en la tienda web. Quisiera confirmar mi pedido y realizar el pago.`
      ]
        .filter(Boolean)
        .join('\n');

      const waUrl = `https://wa.me/${waPhone}?text=${encodeURIComponent(messageLines)}`;
      window.open(waUrl, '_blank', 'noopener,noreferrer');

      showNotification(`Pedido ${folio} guardado en la base de datos y enviado a WhatsApp.`);
    } catch (error) {
      console.error('Error al procesar pedido:', error);
      showNotification('Hubo un problema al guardar el pedido. Intenta nuevamente.', 'error');
    } finally {
      setIsSubmittingOrder(false);
    }
  };

  // ==========================================================================
  // 11. FUNCIONES DEL PANEL ADMINISTRADOR
  // ==========================================================================
  const handleAdminLogin = async (e) => {
    e.preventDefault();
    if (!supabase) {
      setAdminAuthError('Supabase no está configurado para iniciar sesión.');
      return;
    }

    setIsAdminLoginPending(true);
    setAdminAuthError('');
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: adminEmail.trim(),
        password: adminPassword
      });
      if (error) throw error;
      setAdminPassword('');
      setDraftPrices({ ...basePrices });
      setDraftConfig({ ...storeConfig });
    } catch (error) {
      console.error('Error al iniciar sesión de administrador:', error);
      setAdminAuthError(
        error.message === 'Invalid login credentials'
          ? 'Correo o contraseña incorrectos.'
          : `No se pudo iniciar sesión: ${error.message}`
      );
    } finally {
      setIsAdminLoginPending(false);
    }
  };

  const handleAdminLogout = async () => {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) {
      console.error('Error al cerrar sesión de administrador:', error);
      showNotification(`No se pudo cerrar sesión: ${error.message}`, 'error');
      return;
    }
    setAdminPassword('');
    setAdminTab('orders');
  };

  const handleSaveAdminPrices = async () => {
    setBasePrices({ ...draftPrices });
    await idbSaveSetting('basePrices', draftPrices);
    if (supabase) {
      try {
        await supabaseSaveSetting('basePrices', draftPrices);
        setDbStatus('Supabase Activa');
      } catch (error) {
        console.warn('Precios guardados localmente; Supabase no disponible:', error);
        showNotification('Los precios se guardaron localmente, pero no pudieron sincronizarse.', 'error');
        return;
      }
      if (!(await loadPublicStoreData())) return;
    }
    if (hasFirebase && db && fbUser) {
      try {
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'malix_settings', 'prices'), draftPrices);
      } catch (e) {
        console.warn(e);
      }
    }
    showNotification('Lista de precios base actualizada correctamente.');
  };

  const handleResetDefaultPrices = () => {
    const defaults = {};
    CATALOG_PRODUCTS.forEach((p) => {
      defaults[p.id] = p.defaultBasePrice;
    });
    setDraftPrices(defaults);
    showNotification('Valores restaurados en el borrador. Haz clic en "Guardar Precios" para aplicar.');
  };

  const handleRefreshAdminPrices = async () => {
    try {
      let savedPrices = null;
      if (supabase) {
        const settings = await supabaseGetSettings();
        savedPrices = settings?.basePrices || null;
      }
      if (!savedPrices) {
        savedPrices = await idbGetSetting('basePrices');
      }
      if (savedPrices) {
        setBasePrices((prev) => ({ ...prev, ...savedPrices }));
        setDraftPrices({ ...basePrices, ...savedPrices });
      } else {
        const defaults = {};
        CATALOG_PRODUCTS.forEach((p) => {
          defaults[p.id] = p.defaultBasePrice;
        });
        setBasePrices(defaults);
        setDraftPrices(defaults);
      }
      showNotification('Lista de precios actualizada desde el almacenamiento.');
    } catch (error) {
      console.error('Error actualizando lista de precios:', error);
      showNotification('No se pudo actualizar la lista de precios.', 'error');
    }
  };

  const handleSaveAdminSettings = async (e) => {
    e.preventDefault();
    const safeConfig = stripAdminPin(draftConfig);
    setStoreConfig(safeConfig);
    await idbSaveSetting('storeConfig', safeConfig);
    if (supabase) {
      try {
        await supabaseSaveSetting('storeConfig', safeConfig);
        setDbStatus('Supabase Activa');
      } catch (error) {
        console.warn('Configuración guardada localmente; Supabase no disponible:', error);
        showNotification('La configuración se guardó localmente, pero no pudo sincronizarse.', 'error');
        return;
      }
      if (!(await loadPublicStoreData())) return;
    }
    if (hasFirebase && db && fbUser) {
      try {
        await setDoc(doc(db, 'artifacts', appId, 'public', 'data', 'malix_settings', 'config'), safeConfig);
      } catch (e) {
        console.warn(e);
      }
    }
    showNotification('Configuración de tienda guardada.');
  };

  const handleUpdateOrderStatus = async (orderId, newStatus) => {
    const updatedList = orders.map((o) => (o.id === orderId ? { ...o, status: newStatus } : o));
    setOrders(updatedList);
    const target = updatedList.find((o) => o.id === orderId);
    if (target) {
      await idbSaveOrder(target);
      if (selectedOrderDetail?.id === orderId) {
        setSelectedOrderDetail(target);
      }
      if (supabase) {
        try {
          await supabaseUpdateOrderStatus(orderId, newStatus);
        } catch (error) {
          console.warn('Estado guardado localmente; Supabase no disponible:', error);
        }
      }
      if (hasFirebase && db && fbUser) {
        try {
          await updateDoc(doc(db, 'artifacts', appId, 'public', 'data', 'malix_orders', orderId), {
            status: newStatus
          });
        } catch (e) {
          console.warn(e);
        }
      }
    }
    showNotification(`Estado actualizado a "${newStatus}".`);
  };

  const handleDeleteOrder = async (orderId) => {
    setOrders((prev) => prev.filter((o) => o.id !== orderId));
    await idbDeleteOrder(orderId);
    if (supabase) {
      try {
        await supabaseDeleteOrder(orderId);
      } catch (error) {
        console.warn('Pedido eliminado localmente; Supabase no disponible:', error);
      }
    }
    if (selectedOrderDetail?.id === orderId) {
      setSelectedOrderDetail(null);
    }
    if (hasFirebase && db && fbUser) {
      try {
        await deleteDoc(doc(db, 'artifacts', appId, 'public', 'data', 'malix_orders', orderId));
      } catch (e) {
        console.warn(e);
      }
    }
    showNotification(`Pedido ${orderId} eliminado.`);
  };

  const downloadDataUrl = (dataUrl, filename) => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      const matchesStatus = orderStatusFilter === 'Todos' || o.status === orderStatusFilter;
      const q = orderSearch.toLowerCase();
      const matchesSearch =
        !q ||
        o.folio?.toLowerCase().includes(q) ||
        o.customerName?.toLowerCase().includes(q) ||
        o.productModel?.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [orders, orderSearch, orderStatusFilter]);

  // ==========================================================================
  // 12. RENDERIZADO DE LA INTERFAZ
  // ==========================================================================
  return (
    <div className="min-h-screen flex flex-col bg-[#F3F2EC] text-[#1E2019] font-sans">
      {/* Carga de fuentes Google Fonts (incluyendo equivalente fiel a Aero matics italic + fuentes urbanas) */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Anton&family=Barlow+Condensed:ital,wght@0,600;0,700;1,700;1,800&family=Bebas+Neue&family=Montserrat:wght@600;800&family=Oswald:wght@600;700&family=Pacifico&family=Permanent+Marker&family=Playfair+Display:ital,wght@1,700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Press+Start+2P&display=swap');

        body {
          font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
        }
        .font-brand-italic {
          font-family: 'Aero matics italic', 'Barlow Condensed', sans-serif;
          font-style: italic;
        }
        /* Patrón de tablero ajedrezado sutil para previsualizar transparencia en Admin */
        .checkerboard-bg {
          background-color: #f3f4f6;
          background-image: linear-gradient(45deg, #e5e7eb 25%, transparent 25%),
            linear-gradient(-45deg, #e5e7eb 25%, transparent 25%),
            linear-gradient(45deg, transparent 75%, #e5e7eb 75%),
            linear-gradient(-45deg, transparent 75%, #e5e7eb 75%);
          background-size: 16px 16px;
          background-position: 0 0, 0 8px, 8px -8px, -8px 0px;
        }
      `}</style>

      {/* Notificación Toast flotante */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 px-4 py-3 rounded-xl shadow-xl border text-sm font-medium transition-all ${
            toast.type === 'error'
              ? 'bg-red-950 text-white border-red-700'
              : 'bg-[#1E2019] text-[#FAF9F5] border-[#C5CE2B]'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-[#C5CE2B] shrink-0" />
          )}
          <span>{toast.message}</span>
        </div>
      )}

      {/* ====================================================================
          HEADER / BARRA SUPERIOR CON IDENTIDAD EL PERRO MALIX
         ==================================================================== */}
      <header className="sticky top-0 z-[100] bg-white/95 backdrop-blur-xl border-b border-[#626A27]/20 shadow-[0_8px_30px_rgba(30,32,25,0.08)]">
        <div className="max-w-[1440px] mx-auto px-6 sm:px-10 lg:px-12 h-20 flex items-center justify-between">
          <button
            onClick={() => {
              setActiveView('store');
              window.history.pushState({}, '', getStorePath());
              setActiveView('store');
            }}
            className="text-left focus:outline-none hover:opacity-90 transition"
          >
            <MalixLogo className="h-16 sm:h-18" />
          </button>
          <div className="hidden sm:flex items-center gap-2 text-xs font-extrabold uppercase tracking-[0.16em] text-[#626A27]">
            <span className="w-2 h-2 rounded-full bg-[#C5CE2B]" />
            <span>Estudio profesional de estampado</span>
          </div>
        </div>
      </header>

      {/* ====================================================================
          VISTA 1: TIENDA Y PERSONALIZADOR DE 3 COLUMNAS
         ==================================================================== */}
      {activeView === 'store' && (
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-6 sm:py-9">
          <section className="relative overflow-hidden rounded-[28px] bg-[#1E2019] text-white px-5 py-7 sm:px-10 sm:py-10 mb-6 shadow-[0_20px_60px_rgba(30,32,25,0.16)]">
            <div className="absolute -top-24 -right-20 w-72 h-72 rounded-full bg-[#C5CE2B]/10 blur-2xl" />
            <div className="absolute bottom-0 left-1/3 w-48 h-48 rounded-full bg-[#626A27]/20 blur-3xl" />
            <div className="relative grid lg:grid-cols-[1.45fr_0.55fr] gap-7 items-end">
              <div>
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[#C5CE2B]/40 bg-[#C5CE2B]/10 text-[#C5CE2B] text-[11px] font-extrabold uppercase tracking-[0.16em]">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Tu foto, una prenda única</span>
                </div>
                <h1 className="font-brand-italic text-3xl sm:text-5xl font-extrabold leading-[0.95] mt-4 max-w-3xl">
                  Convierte la foto de tu perrito en una playera personalizada
                </h1>
                <p className="text-sm sm:text-base text-white/75 mt-4 max-w-2xl leading-relaxed">
                  Si tienes una foto de tu perrito que quieras imprimir, nosotros te ayudamos a lograrlo.
                  Sube la imagen, acomoda el diseño y elige la prenda, talla y color.
                </p>
                <a
                  href="#personalizador"
                  className="inline-flex items-center gap-2 mt-6 px-5 py-3 rounded-full bg-[#C5CE2B] hover:bg-[#d5df45] text-[#1E2019] font-extrabold text-sm transition"
                >
                  <ImageIcon className="w-4 h-4" />
                  <span>Comienza a crear</span>
                </a>
              </div>

              <div ref={heroStepsRef} className="grid grid-cols-3 gap-2 sm:gap-3">
                {[
                  ['01', 'Sube', 'Tu foto'],
                  ['02', 'Ajusta', 'El diseño'],
                  ['03', 'Crea', 'Tu prenda']
                ].map(([number, title, subtitle]) => (
                  <div
                    key={number}
                    data-hero-step
                    className="relative z-10 rounded-2xl border border-white/10 bg-white/[0.06] p-3 sm:p-4 backdrop-blur-sm"
                  >
                    <span className="text-[#C5CE2B] text-[10px] font-extrabold tracking-widest">
                      {number}
                    </span>
                    <strong className="block text-sm mt-2">{title}</strong>
                    <span className="block text-[11px] text-white/55 mt-0.5">{subtitle}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <div
            id="personalizador"
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start scroll-mt-24"
          >
            {/* --------------------------------------------------------------
                COLUMNA IZQUIERDA (4 cols): IMÁGENES / TEXTO / PRODUCTOS
               -------------------------------------------------------------- */}
            <section className="lg:col-span-4 bg-white rounded-[28px] border border-[#626A27]/15 shadow-[0_16px_45px_rgba(30,32,25,0.08)] overflow-hidden flex flex-col">
              <div className="p-4 border-b border-gray-100 bg-[#FAF9F5]">
                <h2 className="font-brand-italic text-xl font-extrabold text-[#1E2019] tracking-wide uppercase">
                  Imágenes / Productos
                </h2>
                {/* Pestañas exactamente inspiradas en la referencia + Texto */}
                <div className="grid grid-cols-3 gap-1.5 mt-3 bg-gray-200/70 p-1 rounded-xl">
                  <button
                    onClick={() => setLeftTab('imagenes')}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs sm:text-sm font-bold transition ${
                      leftTab === 'imagenes'
                        ? 'bg-white text-[#626A27] shadow-xs'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span>Imágenes</span>
                  </button>
                  <button
                    onClick={() => setLeftTab('texto')}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs sm:text-sm font-bold transition ${
                      leftTab === 'texto'
                        ? 'bg-white text-[#626A27] shadow-xs'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <Type className="w-4 h-4" />
                    <span>Texto</span>
                  </button>
                  <button
                    onClick={() => setLeftTab('productos')}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs sm:text-sm font-bold transition ${
                      leftTab === 'productos'
                        ? 'bg-white text-[#626A27] shadow-xs'
                        : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <Shirt className="w-4 h-4" />
                    <span>Productos</span>
                  </button>
                </div>
              </div>

              {/* CONTENIDO PESTAÑA 1: IMÁGENES */}
              {leftTab === 'imagenes' && (
                <div className="p-4 space-y-4">
                  {/* Zona Drag & Drop inspirada en la imagen de referencia */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                    }}
                    onDrop={handleDrop}
                    className="border-2 border-dashed border-[#626A27]/40 hover:border-[#626A27] bg-[#FAF9F5] rounded-2xl p-6 text-center transition flex flex-col items-center justify-center"
                  >
                    <div className="w-14 h-14 rounded-full bg-[#C5CE2B]/25 flex items-center justify-center mb-3">
                      <Upload className="w-7 h-7 text-[#626A27]" />
                    </div>
                    <p className="text-sm font-semibold text-gray-700 mb-3">
                      Arrastra los archivos aquí para subirlos
                    </p>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => handleImageFile(e.target.files?.[0])}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#626A27] hover:bg-[#51581f] text-white font-bold text-sm shadow-sm transition cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Seleccionar Archivo</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleUseBrandLogo}
                    disabled={isLoadingBrandLogo}
                    className="w-full flex items-center gap-3 p-3 rounded-xl border border-[#626A27]/25 bg-white hover:bg-[#FAF9F5] disabled:opacity-60 transition text-left"
                  >
                    <img
                      src={logo2026}
                      alt="Logo 2026"
                      className="w-12 h-12 object-contain rounded-lg border border-gray-200 bg-white shrink-0"
                    />
                    <div>
                      <strong className="block text-sm text-[#1E2019]">
                        Imprimir con el logo El Perro Malix
                      </strong>
                      <span className="text-xs text-gray-500">
                        {isLoadingBrandLogo
                          ? 'Cargando logo...'
                          : 'Usa el logo oficial 2026 como diseño'}
                      </span>
                    </div>
                  </button>

                  {/* Controles si ya hay una imagen subida */}
                  {uploadedImage && (
                    <div className="p-3.5 rounded-xl bg-[#FAF9F5] border border-[#626A27]/25 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={uploadedImage.dataUrl}
                            alt="Miniatura subida"
                            className="w-11 h-11 object-contain rounded-lg checkerboard-bg border border-gray-200 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-900 truncate">
                              {uploadedImage.name}
                            </p>
                            <p className="text-[11px] text-gray-500">
                              {uploadedImage.width} × {uploadedImage.height} px
                            </p>
                          </div>
                        </div>
                        <button
                          onClick={() => setUploadedImage(null)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition"
                          title="Quitar imagen"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Escala y Rotación */}
                      <div className="space-y-2 pt-1">
                        <div>
                          <div className="flex justify-between text-xs font-semibold text-gray-700 mb-1">
                            <span>Ancho de impresión</span>
                            <div className="flex items-center gap-1">
                              <input
                                key={imgTransform.scale.toFixed(2)}
                                type="number"
                                min={selectedProduct.printRatio.w * 0.15}
                                max={selectedProduct.printRatio.w * 0.98}
                                step="0.1"
                                defaultValue={imageWidthCm.toFixed(1)}
                                onBlur={(e) => {
                                  const cm = Number(e.target.value);
                                  if (!Number.isFinite(cm)) return;
                                  const scale = Math.max(
                                    15,
                                    Math.min(98, (cm / selectedProduct.printRatio.w) * 100)
                                  );
                                  setImgTransform((p) => ({ ...p, scale }));
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') e.currentTarget.blur();
                                }}
                                aria-label="Ancho de impresión en centímetros"
                                className="w-16 rounded-md border border-gray-300 px-1.5 py-0.5 text-right text-xs font-bold"
                              />
                              <span>cm</span>
                            </div>
                          </div>
                          <input
                            type="range"
                            min="15"
                            max="98"
                            value={imgTransform.scale}
                            onChange={(e) =>
                              setImgTransform((p) => ({ ...p, scale: Number(e.target.value) }))
                            }
                            className="w-full accent-[#626A27]"
                          />
                        </div>

                        <div>
                          <div className="flex justify-between text-xs font-semibold text-gray-700 mb-1">
                            <span>Rotación</span>
                            <div className="flex items-center gap-1">
                              <input
                                key={imgTransform.rotation}
                                type="number"
                                min="-180"
                                max="180"
                                step="1"
                                defaultValue={imgTransform.rotation}
                                onChange={(e) => {
                                  if (e.target.value === '') return;
                                  const rotation = Number(e.target.value);
                                  if (Number.isFinite(rotation)) {
                                    setImgTransform((p) => ({
                                      ...p,
                                      rotation: Math.max(-180, Math.min(180, rotation))
                                    }));
                                  }
                                }}
                                onBlur={(e) => {
                                  const value = e.target.value === '' ? 0 : Number(e.target.value);
                                  const rotation = Math.max(-180, Math.min(180, Number.isFinite(value) ? value : 0));
                                  setImgTransform((p) => ({ ...p, rotation }));
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') e.currentTarget.blur();
                                }}
                                aria-label="Rotación de la imagen en grados"
                                className="w-16 rounded-md border border-gray-300 px-1.5 py-0.5 text-right text-xs font-bold"
                              />
                              <span>°</span>
                            </div>
                          </div>
                          <input
                            type="range"
                            min="-180"
                            max="180"
                            value={imgTransform.rotation}
                            onChange={(e) =>
                              setImgTransform((p) => ({ ...p, rotation: Number(e.target.value) }))
                            }
                            className="w-full accent-[#626A27]"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setImgTransform((p) => ({ ...p, x: 50, y: 45, rotation: 0 }))
                          }
                          className="w-full py-1.5 text-xs font-bold text-[#626A27] bg-[#626A27]/10 hover:bg-[#626A27]/20 rounded-lg flex items-center justify-center gap-1.5 transition"
                        >
                          <AlignCenter className="w-3.5 h-3.5" />
                          <span>Centrar imagen en el área</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Requisitos técnicos como en la imagen de referencia */}
                  <div className="text-xs text-gray-600 space-y-2 pt-1 border-t border-gray-100">
                    <p className="font-bold text-gray-800">
                      Las imágenes que desees imprimir deben cumplir con los siguientes requisitos:
                    </p>
                    <ul className="list-disc pl-4 space-y-1 text-gray-600">
                      <li>
                        Formatos aceptados: <strong>.PNG sin fondo</strong> (recomendado) o .JPG de alta calidad.
                      </li>
                      <li>
                        Deben estar al tamaño proporcional al área máxima del modelo ({selectedProduct.printAreaFront}).
                      </li>
                      <li>
                        Tu archivo original se guardará íntegro en nuestra base de datos para una impresión nítida.
                      </li>
                    </ul>
                  </div>
                </div>
              )}

              {/* CONTENIDO PESTAÑA 2: TEXTO PERSONALIZADO CON FUENTES DEL RUBRO */}
              {leftTab === 'texto' && (
                <div className="p-4 space-y-4">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 mb-1.5">
                      Texto a estampar
                    </label>
                    <textarea
                      rows={2}
                      value={customText}
                      onChange={(e) => {
                        setCustomText(e.target.value);
                        setActiveLayer('text');
                      }}
                      placeholder="Ej. EL PERRO MALIX 2026..."
                      className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:border-[#626A27] focus:ring-2 focus:ring-[#626A27]/20"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={handleAddExtraText}
                    className="w-full flex items-center justify-center gap-2 py-2 rounded-xl border border-dashed border-[#626A27] text-[#626A27] font-bold text-sm hover:bg-[#626A27]/10 transition"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Añadir otro texto</span>
                  </button>

                  {extraTextLayers.map((layer, index) => (
                    <div
                      key={layer.id}
                      className={`p-3 rounded-xl border space-y-3 ${
                        activeExtraTextId === layer.id
                          ? 'border-[#626A27] bg-[#626A27]/5'
                          : 'border-gray-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-xs uppercase text-gray-700">
                          Texto adicional {index + 1}
                        </strong>
                        <button
                          type="button"
                          onClick={() => {
                            setExtraTextLayers((prev) =>
                              prev.filter((item) => item.id !== layer.id)
                            );
                            setActiveExtraTextId(null);
                          }}
                          className="p-1 text-red-600 hover:bg-red-50 rounded-lg"
                          aria-label="Eliminar texto adicional"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={layer.text}
                        onFocus={() => setActiveExtraTextId(layer.id)}
                        onChange={(e) => {
                          updateExtraText(layer.id, { text: e.target.value });
                          setActiveExtraTextId(layer.id);
                          setActiveLayer('text');
                        }}
                        className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                      />
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-bold text-gray-700 mb-1">
                            Tamaño
                          </label>
                          <input
                            type="range"
                            min="10"
                            max="80"
                            value={layer.config.size}
                            onChange={(e) =>
                              updateExtraText(layer.id, {
                                config: { size: Number(e.target.value) }
                              })
                            }
                            className="w-full accent-[#626A27]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-gray-700 mb-1">
                            Rotación
                          </label>
                          <input
                            key={`${layer.id}-${layer.config.rotation}`}
                            type="number"
                            min="-180"
                            max="180"
                            step="1"
                            defaultValue={layer.config.rotation}
                            onChange={(e) => {
                              if (e.target.value === '') return;
                              const rotation = Number(e.target.value);
                              if (Number.isFinite(rotation)) {
                                updateExtraText(layer.id, {
                                  config: {
                                    rotation: Math.max(-180, Math.min(180, rotation))
                                  }
                                });
                              }
                            }}
                            onBlur={(e) => {
                              const value = e.target.value === '' ? 0 : Number(e.target.value);
                              const rotation = Math.max(-180, Math.min(180, Number.isFinite(value) ? value : 0));
                              updateExtraText(layer.id, { config: { rotation } });
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            aria-label="Rotación del texto en grados"
                            className="w-full rounded-md border border-gray-300 px-2 py-1 text-right text-xs font-bold mb-1"
                          />
                          <input
                            type="range"
                            min="-180"
                            max="180"
                            value={layer.config.rotation}
                            onChange={(e) =>
                              updateExtraText(layer.id, {
                                config: { rotation: Number(e.target.value) }
                              })
                            }
                            className="w-full accent-[#626A27]"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="text-[11px] font-bold text-gray-700">
                          Color
                        </label>
                        <input
                          type="color"
                          value={layer.config.color}
                          onChange={(e) =>
                            updateExtraText(layer.id, {
                              config: { color: e.target.value }
                            })
                          }
                          className="w-8 h-8 rounded cursor-pointer"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-gray-700 mb-1">
                          Tipografía
                        </label>
                        <select
                          value={layer.config.fontFamily}
                          onChange={(e) => {
                            const font = DESIGN_FONTS.find(
                              (item) => item.family === e.target.value
                            );
                            updateExtraText(layer.id, {
                              config: {
                                fontFamily: e.target.value,
                                fontStyle: font?.style || 'normal',
                                fontWeight: font?.weight || '400'
                              }
                            });
                          }}
                          className="w-full rounded-lg border border-gray-300 px-2 py-1.5 text-xs"
                        >
                          {DESIGN_FONTS.map((font) => (
                            <option key={font.name} value={font.family}>
                              {font.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  ))}

                  {/* Selector de Fuentes Precargadas del Rubro */}
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 mb-1.5">
                      Tipografía (Fuentes del rubro)
                    </label>
                    <div className="grid grid-cols-1 gap-1.5 max-h-48 overflow-y-auto pr-1">
                      {DESIGN_FONTS.map((f) => {
                        const isSelected = textConfig.fontFamily === f.family;
                        return (
                          <button
                            key={f.name}
                            type="button"
                            onClick={() => {
                              setTextConfig((p) => ({
                                ...p,
                                fontFamily: f.family,
                                fontStyle: f.style,
                                fontWeight: f.weight
                              }));
                              setActiveLayer('text');
                            }}
                            className={`flex items-center justify-between px-3 py-2 rounded-xl border text-left transition ${
                              isSelected
                                ? 'border-[#626A27] bg-[#626A27]/10 text-[#1E2019]'
                                : 'border-gray-200 hover:border-gray-300 bg-white'
                            }`}
                          >
                            <span
                              style={{
                                fontFamily: f.family,
                                fontStyle: f.style,
                                fontWeight: f.weight
                              }}
                              className="text-base truncate"
                            >
                              {customText.trim() || f.label}
                            </span>
                            {isSelected && <Check className="w-4 h-4 text-[#626A27] shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Color de Texto */}
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-gray-700 mb-1.5">
                      Color de tinta del texto
                    </label>
                    <div className="flex flex-wrap gap-2 items-center">
                      {[
                        '#FFFFFF',
                        '#1E2019',
                        '#C5CE2B',
                        '#626A27',
                        '#986939',
                        '#CC0909',
                        '#F3B62C',
                        '#2D5298',
                        '#FF3E8A'
                      ].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setTextConfig((p) => ({ ...p, color: hex }))}
                          className={`w-7 h-7 rounded-full border transition ${
                            textConfig.color === hex
                              ? 'ring-2 ring-offset-2 ring-[#626A27] scale-110'
                              : 'border-gray-300'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                      <div className="relative w-8 h-8 shrink-0">
                        <input
                          type="color"
                          value={textConfig.color}
                          onChange={(e) =>
                            setTextConfig((p) => ({ ...p, color: e.target.value }))
                          }
                          className="w-full h-full rounded cursor-pointer border-0 bg-transparent"
                          title="Color personalizado"
                        />
                        <Pipette
                          className="absolute inset-0 m-auto w-4 h-4 text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)] pointer-events-none"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Tamaño y Rotación de texto */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-xs font-semibold text-gray-700 mb-1">
                        <span>Ancho del texto</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0.5"
                            max={selectedProduct.printRatio.w}
                            step="0.1"
                            value={textConfig.widthCm.toFixed(1)}
                            onChange={(e) => handleTextWidthCmChange(e.target.value)}
                            aria-label="Ancho del texto en centímetros"
                            className="w-16 rounded-md border border-gray-300 px-1.5 py-0.5 text-right text-xs font-bold"
                          />
                          <span>cm</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="0.5"
                        max={selectedProduct.printRatio.w}
                        step="0.1"
                        value={textConfig.widthCm}
                        onChange={(e) => handleTextWidthCmChange(e.target.value)}
                        className="w-full accent-[#626A27]"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-semibold text-gray-700 mb-1">
                        <span>Ángulo</span>
                        <div className="flex items-center gap-1">
                          <input
                            key={textConfig.rotation}
                            type="number"
                            min="-180"
                            max="180"
                            step="1"
                            defaultValue={textConfig.rotation}
                            onChange={(e) => {
                              if (e.target.value === '') return;
                              const rotation = Number(e.target.value);
                              if (Number.isFinite(rotation)) {
                                setTextConfig((p) => ({
                                  ...p,
                                  rotation: Math.max(-180, Math.min(180, rotation))
                                }));
                              }
                            }}
                            onBlur={(e) => {
                              const value = e.target.value === '' ? 0 : Number(e.target.value);
                              const rotation = Math.max(-180, Math.min(180, Number.isFinite(value) ? value : 0));
                              setTextConfig((p) => ({ ...p, rotation }));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            aria-label="Ángulo del texto en grados"
                            className="w-16 rounded-md border border-gray-300 px-1.5 py-0.5 text-right text-xs font-bold"
                          />
                          <span>°</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="-180"
                        max="180"
                        value={textConfig.rotation}
                        onChange={(e) =>
                          setTextConfig((p) => ({ ...p, rotation: Number(e.target.value) }))
                        }
                        className="w-full accent-[#626A27]"
                      />
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setTextConfig((p) => ({ ...p, x: 50, y: 78, rotation: 0 }))}
                      className="flex-1 py-2 text-xs font-bold text-[#626A27] bg-[#626A27]/10 hover:bg-[#626A27]/20 rounded-xl transition"
                    >
                      Centrar texto
                    </button>
                    {customText && (
                      <button
                        type="button"
                        onClick={() => setCustomText('')}
                        className="px-3 py-2 text-xs font-bold text-red-600 bg-red-50 hover:bg-red-100 rounded-xl transition"
                      >
                        Borrar
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* CONTENIDO PESTAÑA 3: CATÁLOGO DE PRODUCTOS (20 MODELOS DEL PDF) */}
              {leftTab === 'productos' && (
                <div className="p-3.5 space-y-3">
                  {/* Filtros por corte / categoría */}
                  <div className="flex flex-wrap gap-1.5">
                    {['Todos', 'Unisex', 'Mujer', 'Infantil', 'Sudaderas', 'Alta Calidad'].map(
                      (cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setProductFilter(cat)}
                          className={`px-2.5 py-1 rounded-full text-xs font-bold transition ${
                            productFilter === cat
                              ? 'bg-[#626A27] text-white'
                              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                          }`}
                        >
                          {cat}
                        </button>
                      )
                    )}
                  </div>

                  {/* Listado de modelos */}
                  <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
                    {filteredProducts.map((prod) => {
                      const isCurrent = prod.id === selectedProduct.id;
                      const isGuideOpen = expandedProductGuideId === prod.id || isCurrent;
                      const prodBase = Number(basePrices[prod.id] ?? prod.defaultBasePrice);
                      const prodPublic =
                        publicPrices[prod.id]?.publicPrice ??
                        Math.round(prodBase * (1 + Number(storeConfig.markupPercent || 25) / 100));

                      return (
                        <div
                          key={prod.id}
                          className={`rounded-xl border transition overflow-hidden ${
                            isCurrent
                              ? 'border-[#626A27] bg-[#626A27]/6 ring-1 ring-[#626A27]'
                              : 'border-gray-200 hover:border-[#626A27]/50 bg-white'
                          }`}
                        >
                          <div
                            onClick={() => setSelectedProductId(prod.id)}
                            className="w-full text-left p-3 cursor-pointer flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 text-[11px] font-extrabold rounded bg-[#1E2019] text-[#C5CE2B]">
                                  {prod.model}
                                </span>
                                <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-gray-100 text-gray-700">
                                  {prod.cut}
                                </span>
                                {prod.quality === 'Alta' && (
                                  <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#986939]/15 text-[#986939]">
                                    Alta Calidad
                                  </span>
                                )}
                                {prod.isNeon && (
                                  <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-pink-100 text-pink-700">
                                    Neón
                                  </span>
                                )}
                              </div>
                              <p className="text-xs font-bold text-gray-900 mt-1.5 leading-snug">
                                {prod.name}
                              </p>
                              <p className="text-[11px] text-gray-500 mt-0.5">
                                {prod.composition} · {prod.weight} · {prod.fabric}
                              </p>
                            </div>

                            <div className="text-right shrink-0 flex flex-col items-end">
                              <span className="block text-sm font-extrabold text-[#626A27]">
                                {isPublicStoreDataLoading
                                  ? 'Cargando...'
                                  : publicStoreDataError
                                    ? 'N/D'
                                    : `$${prodPublic}`}
                              </span>
                              <span className="text-[10px] text-gray-400">MXN</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedProductGuideId(
                                    expandedProductGuideId === prod.id ? null : prod.id
                                  );
                                }}
                                className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-extrabold text-[#986939] hover:underline"
                              >
                                <Ruler className="w-3 h-3" />
                                <span>Tallas</span>
                              </button>
                            </div>
                          </div>

                          {/* Guía de tallas integrada directamente en cada producto */}
                          {isGuideOpen && (
                            <div className="px-3 pb-3 pt-1 border-t border-gray-100 bg-white/90">
                              <SizeGuideTable product={prod} compact={true} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* --------------------------------------------------------------
                COLUMNA CENTRAL (5 cols): VISOR INTERACTIVO DE LA PRENDA
               -------------------------------------------------------------- */}
            <section className="lg:col-span-5 bg-white rounded-[28px] border border-[#626A27]/15 shadow-[0_16px_45px_rgba(30,32,25,0.08)] p-4 sm:p-5 flex flex-col">
              {/* Encabezado del modelo + Botón Detalles (igual que la referencia) */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-md text-xs font-extrabold bg-[#626A27] text-white">
                      Modelo {selectedProduct.model}
                    </span>
                    <span className="text-xs font-semibold text-[#986939]">
                      {selectedProduct.composition}
                    </span>
                  </div>
                  <h1 className="font-brand-italic text-xl sm:text-2xl font-extrabold text-[#1E2019] mt-1 leading-tight">
                    {selectedProduct.name}
                  </h1>
                </div>

                <div className="shrink-0 flex flex-col items-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowDetailsModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-800 text-xs font-bold transition"
                  >
                    <Info className="w-3.5 h-3.5 text-[#626A27]" />
                    <span>Detalles</span>
                  </button>
                  {REAL_PRODUCT_PHOTOS[selectedProduct.id] && (
                    <img
                      src={REAL_PRODUCT_PHOTOS[selectedProduct.id]}
                      alt={`Foto real de ${selectedProduct.name}`}
                      className="w-24 h-24 sm:w-28 sm:h-28 object-cover object-bottom rounded-xl border border-gray-200 bg-gray-50"
                    />
                  )}
                </div>
              </div>

              {/* Selector EXCLUSIVO de cara de impresión: FRENTE o ATRÁS (nunca ambas) */}
              <div className="flex flex-wrap items-center justify-between gap-2 my-3 bg-[#FAF9F5] p-2 rounded-xl border border-gray-200/80">
                <span className="text-xs font-bold text-gray-600 pl-1">
                  Cara a estampar (1 vista):
                </span>
                <div className="inline-flex rounded-lg bg-gray-200/80 p-1">
                  {['Frente', 'Atrás'].map((sideOption) => (
                    <button
                      key={sideOption}
                      type="button"
                      onClick={() => setPrintSide(sideOption)}
                      className={`px-4 py-1.5 rounded-md text-xs font-extrabold transition ${
                        printSide === sideOption
                          ? 'bg-[#626A27] text-white shadow-xs'
                          : 'text-gray-700 hover:text-black'
                      }`}
                    >
                      {sideOption}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lienzo Interactivo con Prenda + Área de Impresión Arrastrable */}
              <div className="relative flex-1 min-h-[420px] sm:min-h-[490px] bg-gradient-to-b from-gray-50 to-gray-100/70 rounded-2xl border border-gray-200/70 flex items-center justify-center overflow-hidden p-3">
                {/* Etiqueta flotante del color y vista */}
                <div className="absolute top-3 left-3 z-10 flex items-center gap-2 bg-white/90 backdrop-blur px-2.5 py-1 rounded-full border border-gray-200 text-[11px] font-bold text-gray-700 shadow-2xs">
                  <span
                    className="w-3 h-3 rounded-full border border-gray-300"
                    style={{ backgroundColor: selectedColor.hex }}
                  />
                  <span>
                    {selectedColor.name} · {printSide}
                  </span>
                </div>

                {/* Mockup fotográfico realista de la prenda que cambia dinámicamente de color y silueta */}
                <div className="relative w-full max-w-[400px] aspect-[640/740] flex items-center justify-center">
                  <GarmentPhotoMockup
                    shape={selectedProduct.shape}
                    side={printSide}
                    colorHex={selectedColor.hex}
                  />

                  {/* Área máxima de impresión delimitada (40x50 cm o 26x32 cm) */}
                  <div
                    ref={printAreaRef}
                    style={{
                      width: selectedProduct.printRatio.w === 40 ? '41%' : '35%',
                      aspectRatio: `${selectedProduct.printRatio.w} / ${selectedProduct.printRatio.h}`,
                      top:
                        selectedProduct.shape === 'hoodie-unisex' && printSide === 'Frente'
                          ? '27%'
                          : '26%'
                    }}
                    className="absolute left-1/2 -translate-x-1/2 border border-dashed border-[#C5CE2B] bg-black/[0.02] rounded-sm overflow-hidden"
                  >
                    {centerGuide.horizontal && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 right-0 top-1/2 border-t border-dashed border-[#FF2D55] pointer-events-none z-10"
                      />
                    )}
                    {centerGuide.vertical && (
                      <span
                        aria-hidden="true"
                        className="absolute top-0 bottom-0 left-1/2 border-l border-dashed border-[#FF2D55] pointer-events-none z-10"
                      />
                    )}

                    {/* Indicador de medida máxima */}
                    <span className="absolute bottom-1 right-1.5 text-[9px] font-bold px-1 rounded bg-black/45 text-white pointer-events-none select-none">
                      Máx{' '}
                      {printSide === 'Frente'
                        ? selectedProduct.printAreaFront
                        : selectedProduct.printAreaBack}
                    </span>

                    {/* Capa 1: Imagen subida por el cliente */}
                    {uploadedImage && (
                      <div
                        ref={imageLayerRef}
                        onMouseDown={(e) => handlePointerDown(e, 'image')}
                        onTouchStart={(e) => handlePointerDown(e, 'image')}
                        style={{
                          left: `${imgTransform.x}%`,
                          top: `${imgTransform.y}%`,
                          width: `${imgTransform.scale}%`,
                          transform: `translate(-50%, -50%) rotate(${imgTransform.rotation}deg)`
                        }}
                        className={`absolute cursor-grab active:cursor-grabbing select-none ${
                          draggingTarget === 'image'
                            ? 'ring-1 ring-[#C5CE2B]'
                            : ''
                        }`}
                      >
                        <img
                          src={uploadedImage.dataUrl}
                          alt="Diseño cliente"
                          draggable={false}
                          className="w-full h-auto object-contain pointer-events-none"
                        />
                      </div>
                    )}

                    {/* Capa 2: Texto personalizado */}
                    {customText.trim() && (
                      <div
                        ref={textLayerRef}
                        onMouseDown={(e) => {
                          setActiveExtraTextId(null);
                          handlePointerDown(e, 'text');
                        }}
                        onTouchStart={(e) => {
                          setActiveExtraTextId(null);
                          handlePointerDown(e, 'text');
                        }}
                        style={{
                          left: `${textConfig.x}%`,
                          top: `${textConfig.y}%`,
                          transform: `translate(-50%, -50%) rotate(${textConfig.rotation}deg)`,
                          fontFamily: textConfig.fontFamily,
                          fontStyle: textConfig.fontStyle,
                          fontWeight: textConfig.fontWeight,
                          color: textConfig.color,
                          fontSize: `${textConfig.size}px`,
                          lineHeight: 1.15
                        }}
                        className={`absolute whitespace-pre-wrap text-center cursor-grab active:cursor-grabbing select-none px-1 ${
                          draggingTarget === 'text' && !activeExtraTextId
                            ? 'ring-1 ring-[#C5CE2B]'
                            : ''
                        }`}
                      >
                        {customText}
                      </div>
                    )}

                    {extraTextLayers.map((layer) => (
                      <div
                        key={layer.id}
                        ref={(element) => {
                          extraTextRefs.current[layer.id] = element;
                        }}
                        onMouseDown={(e) => {
                          setActiveExtraTextId(layer.id);
                          handlePointerDown(e, 'text');
                        }}
                        onTouchStart={(e) => {
                          setActiveExtraTextId(layer.id);
                          handlePointerDown(e, 'text');
                        }}
                        style={{
                          left: `${layer.config.x}%`,
                          top: `${layer.config.y}%`,
                          transform: `translate(-50%, -50%) rotate(${layer.config.rotation}deg)`,
                          fontFamily: layer.config.fontFamily,
                          fontStyle: layer.config.fontStyle,
                          fontWeight: layer.config.fontWeight,
                          color: layer.config.color,
                          fontSize: `${layer.config.size}px`,
                          lineHeight: 1.15
                        }}
                        className={`absolute whitespace-pre-wrap text-center cursor-grab active:cursor-grabbing select-none px-1 ${
                          draggingTarget === 'text' && activeExtraTextId === layer.id
                            ? 'ring-1 ring-[#C5CE2B]'
                            : ''
                        }`}
                      >
                        {layer.text}
                      </div>
                    ))}

                    {/* Guía visual cuando aún no hay imagen ni texto */}
                    {!uploadedImage &&
                      !customText.trim() &&
                      extraTextLayers.every((layer) => !layer.text.trim()) && (
                      <div className="w-full h-full flex flex-col items-center justify-center text-center p-2 pointer-events-none">
                        <span className="text-[11px] font-bold px-2 py-1 rounded bg-white/85 text-gray-700 shadow-2xs">
                          Área de impresión
                          <br />
                          {printSide === 'Frente'
                            ? selectedProduct.printAreaFront
                            : selectedProduct.printAreaBack}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-gray-500 text-center mt-2.5 flex items-center justify-center gap-1.5">
                <Move className="w-3.5 h-3.5 text-[#626A27]" />
                <span>
                  Arrastra tu imagen o texto dentro del recuadro punteado para acomodarlo.
                </span>
              </p>
            </section>

            {/* --------------------------------------------------------------
                COLUMNA DERECHA (3 cols): SELECCIONA LOS COLORES + PEDIDO
               -------------------------------------------------------------- */}
            <section className="lg:col-span-3 bg-white rounded-[28px] border border-[#626A27]/15 shadow-[0_16px_45px_rgba(30,32,25,0.08)] p-4 sm:p-5 flex flex-col space-y-5">
              {/* Selector de colores estándar como en la imagen de referencia */}
              <div>
                <h2 className="font-brand-italic text-xl font-extrabold text-[#1E2019] tracking-wide uppercase">
                  Selecciona los colores
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Color activo:{' '}
                  <strong className="text-[#1E2019]">{selectedColor.name}</strong>
                </p>

                <div className="grid grid-cols-5 gap-2.5 mt-3.5 p-3 rounded-2xl bg-[#FAF9F5] border border-gray-200/70">
                  {availableColors.map((col) => {
                    const isSelected = col.id === selectedColor.id;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => setSelectedColorId(col.id)}
                        title={col.name}
                        className={`w-9 h-9 rounded-full mx-auto flex items-center justify-center transition-transform focus:outline-none ${
                          isSelected
                            ? 'ring-2 ring-offset-2 ring-[#626A27] scale-110 shadow-sm'
                            : 'border border-gray-300/90 hover:scale-105'
                        }`}
                        style={{ backgroundColor: col.hex }}
                      >
                        {isSelected && (
                          <X
                            className={`w-4 h-4 stroke-[3] ${
                              col.isLight ? 'text-[#1E2019]' : 'text-white'
                            }`}
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selector de Talla + Guía de Tallas integrada siempre visible */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-extrabold uppercase tracking-wider text-gray-700">
                    Talla
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowInlineSizeGuide((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-[#626A27] hover:underline"
                  >
                    <Ruler className="w-3.5 h-3.5" />
                    <span>{showInlineSizeGuide ? 'Ocultar guía' : 'Ver guía de tallas'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {selectedProduct.sizes.map((s) => {
                    const active = selectedSize === s.label;
                    const is2XL =
                      s.label.toUpperCase().includes('XXL') ||
                      s.label.toUpperCase().includes('2XL');
                    return (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => setSelectedSize(s.label)}
                        className={`py-2 px-2 rounded-xl border text-xs font-bold transition flex flex-col items-center justify-center ${
                          active
                            ? 'bg-[#626A27] text-white border-[#626A27] shadow-xs'
                            : 'bg-white text-gray-800 border-gray-200 hover:border-[#626A27]/50'
                        }`}
                      >
                        <span>{s.label}</span>
                        {s.age && (
                          <span
                            className={`text-[9px] font-bold ${
                              active ? 'text-white/90' : 'text-gray-500'
                            }`}
                          >
                            {s.age}
                          </span>
                        )}
                        {is2XL && (
                          <span
                            className={`text-[10px] font-extrabold ${
                              active ? 'text-[#C5CE2B]' : 'text-[#986939]'
                            }`}
                          >
                            +${storeConfig.xxlExtra}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Tabla de Guía de Tallas del modelo elegido */}
                {showInlineSizeGuide && (
                  <div className="mt-3">
                    <SizeGuideTable product={selectedProduct} />
                  </div>
                )}
              </div>

              {/* Cantidad */}
              <div className="flex items-center justify-between">
                <label className="text-xs font-extrabold uppercase tracking-wider text-gray-700">
                  Cantidad
                </label>
                <div className="inline-flex items-center border border-gray-300 rounded-xl overflow-hidden bg-white">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="px-3 py-1.5 text-sm font-extrabold hover:bg-gray-100"
                  >
                    −
                  </button>
                  <span className="px-4 py-1.5 text-sm font-extrabold">{quantity}</span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => q + 1)}
                    className="px-3 py-1.5 text-sm font-extrabold hover:bg-gray-100"
                  >
                    +
                  </button>
                </div>
              </div>

              {/* Resumen de Precio */}
              <div className="p-3.5 rounded-2xl bg-[#FAF9F5] border border-[#626A27]/25 space-y-1.5">
                <div className="flex justify-between text-xs text-gray-600">
                  <span>Precio unitario ({selectedProduct.model}):</span>
                  <span className="font-bold text-gray-900">
                    {isPublicStoreDataLoading
                      ? 'Cargando...'
                      : publicStoreDataError
                        ? 'No disponible'
                        : `$${pricing.publicUnitBase.toFixed(2)} MXN`}
                  </span>
                </div>
                {pricing.isXXL && (
                  <div className="flex justify-between text-xs text-[#986939] font-semibold">
                    <span>Extra talla 2XL / XXL:</span>
                    <span>+${pricing.xxlSurcharge.toFixed(2)} MXN</span>
                  </div>
                )}
                <div className="flex justify-between text-xs text-gray-600">
                  <span>Estampado incluido:</span>
                  <span className="font-bold text-[#626A27]">{printSide} (1 cara)</span>
                </div>
                <div className="pt-2 mt-1 border-t border-gray-200 flex items-baseline justify-between">
                  <span className="text-xs font-extrabold uppercase text-gray-800">Total:</span>
                  <span className="font-brand-italic text-2xl font-extrabold text-[#626A27]">
                    {isPublicStoreDataLoading || publicStoreDataError ? (
                      isPublicStoreDataLoading ? 'Cargando...' : 'No disponible'
                    ) : (
                      <>
                        ${pricing.total.toFixed(2)}{' '}
                        <span className="text-xs font-sans font-bold text-gray-500">MXN</span>
                      </>
                    )}
                  </span>
                </div>
              </div>

              <div className="text-[11px] leading-relaxed text-gray-500 space-y-1">
                <p>Todos los precios incluyen IVA + 1 impresión DTG.</p>
                <p>Cambio de precios sin previo aviso.</p>
              </div>

              <button
                type="button"
                onClick={handleAddCurrentItem}
                disabled={
                  isAddingCartItem ||
                  (Boolean(supabase) && (isPublicStoreDataLoading || publicStoreDataError))
                }
                className="w-full py-3 px-4 rounded-full bg-[#626A27] hover:bg-[#51581f] disabled:opacity-60 disabled:cursor-not-allowed text-white font-extrabold text-sm shadow-md transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <Plus className="w-5 h-5 text-[#C5CE2B]" />
                <span>
                  {isAddingCartItem ? 'Añadiendo prenda...' : 'Añadir esta prenda al pedido y seguir creando'}
                </span>
              </button>

              {/* Botón Principal de Confirmación y WhatsApp */}
              <button
                type="button"
                onClick={handleOpenCheckout}
                disabled={
                  Boolean(supabase) && (isPublicStoreDataLoading || publicStoreDataError)
                }
                className="w-full py-3.5 px-4 rounded-full bg-[#986939] hover:bg-[#82582e] disabled:opacity-60 disabled:cursor-not-allowed text-white font-extrabold text-sm shadow-md hover:shadow-lg transition flex items-center justify-center gap-2 cursor-pointer"
              >
                <MessageCircle className="w-5 h-5 text-[#C5CE2B]" />
                <span>Cotizar envío y Pedir por WhatsApp</span>
              </button>
            </section>
          </div>
        </main>
      )}

      {/* ====================================================================
          VISTA 2: PANEL ADMINISTRADOR (PEDIDOS, ARCHIVOS LIMPIOS Y PRECIOS)
         ==================================================================== */}
      {activeView === 'admin' && (
        <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6">
          {isAdminAuthLoading ? (
            <div className="max-w-md mx-auto mt-10 bg-white rounded-2xl border border-[#626A27]/25 shadow-lg p-6 text-center text-sm text-gray-600">
              Verificando sesión de administrador...
            </div>
          ) : !isAdminAuthenticated ? (
            /* Pantalla de acceso con Supabase Auth */
            <div className="max-w-md mx-auto mt-10 bg-white rounded-2xl border border-[#626A27]/25 shadow-lg p-6 sm:p-8 text-center">
              <div className="w-14 h-14 rounded-2xl bg-[#626A27]/15 text-[#626A27] flex items-center justify-center mx-auto mb-4">
                <Lock className="w-7 h-7" />
              </div>
              <h2 className="font-brand-italic text-2xl font-extrabold text-[#1E2019] uppercase">
                Panel Administrativo
              </h2>
              <p className="text-xs text-gray-500 mt-1">
                Inicia sesión para consultar diseños de clientes, gestionar pedidos y modificar
                precios.
              </p>

              <form onSubmit={handleAdminLogin} className="mt-5 space-y-3">
                <input
                  type="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="Correo electrónico"
                  autoComplete="username"
                  required
                  className="w-full rounded-xl border border-gray-300 px-4 py-2.5 text-sm focus:outline-none focus:border-[#626A27]"
                />
                <input
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Contraseña"
                  autoComplete="current-password"
                  required
                  className="w-full rounded-xl border border-gray-300 px-4 py-2.5 text-sm focus:outline-none focus:border-[#626A27]"
                />
                {adminAuthError && (
                  <p className="text-xs font-bold text-red-600">{adminAuthError}</p>
                )}
                <button
                  type="submit"
                  disabled={isAdminLoginPending}
                  className="w-full py-2.5 rounded-xl bg-[#626A27] hover:bg-[#51581f] disabled:opacity-60 text-white font-bold text-sm transition"
                >
                  {isAdminLoginPending ? 'Iniciando sesión...' : 'Iniciar sesión'}
                </button>
              </form>
            </div>
          ) : (
            /* Panel Admin Desbloqueado */
            <div className="space-y-6">
              {/* Barra superior de Admin */}
              <div className="bg-white rounded-2xl border border-[#626A27]/20 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-[#C5CE2B] text-[#1E2019]">
                      ADMIN ACTIVO
                    </span>
                    <span className="text-xs text-gray-500 flex items-center gap-1">
                      <Database className="w-3.5 h-3.5 text-[#626A27]" />
                      {dbStatus}
                    </span>
                  </div>
                  <h1 className="font-brand-italic text-2xl font-extrabold text-[#1E2019] mt-1">
                    Administración El perro Malix
                  </h1>
                </div>

                {/* Pestañas del Admin */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setAdminTab('orders')}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                      adminTab === 'orders'
                        ? 'bg-[#626A27] text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    <ShoppingBag className="w-4 h-4" />
                    <span>Pedidos ({orders.length})</span>
                  </button>

                  <button
                    onClick={() => {
                      setAdminTab('prices');
                      setDraftPrices({ ...basePrices });
                    }}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                      adminTab === 'prices'
                        ? 'bg-[#626A27] text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    <DollarSign className="w-4 h-4" />
                    <span>Lista de Precios Base</span>
                  </button>

                  <button
                    onClick={() => {
                      setAdminTab('settings');
                      setDraftConfig({ ...storeConfig });
                    }}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                      adminTab === 'settings'
                        ? 'bg-[#626A27] text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    <Settings className="w-4 h-4" />
                    <span>Configuración</span>
                  </button>

                  <button
                    onClick={handleAdminLogout}
                    className="p-2 rounded-xl bg-red-50 text-red-600 hover:bg-red-100 transition"
                    title="Cerrar sesión Admin"
                    aria-label="Cerrar sesión Admin"
                  >
                    <Unlock className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* ------------------------------------------------------------
                  ADMIN TAB 1: PEDIDOS Y DESCARGA DE ARCHIVOS SIN PLAYERA
                 ------------------------------------------------------------ */}
              {adminTab === 'orders' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  {/* Listado de pedidos */}
                  <div className="lg:col-span-7 bg-white rounded-2xl border border-[#626A27]/20 p-4 sm:p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row gap-3">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={orderSearch}
                          onChange={(e) => setOrderSearch(e.target.value)}
                          placeholder="Buscar por folio, cliente o modelo..."
                          className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border border-gray-300 focus:outline-none focus:border-[#626A27]"
                        />
                      </div>
                      <select
                        value={orderStatusFilter}
                        onChange={(e) => setOrderStatusFilter(e.target.value)}
                        className="px-3 py-2 text-xs sm:text-sm rounded-xl border border-gray-300 bg-white font-semibold"
                      >
                        <option value="Todos">Todos los estados</option>
                        <option value="Pendiente de pago">Pendiente de pago</option>
                        <option value="Pagado">Pagado</option>
                        <option value="En producción">En producción</option>
                        <option value="Enviado">Enviado</option>
                      </select>
                    </div>

                    {filteredOrders.length === 0 ? (
                      <div className="text-center py-14 px-4 bg-[#FAF9F5] rounded-2xl border border-dashed border-gray-300">
                        <ShoppingBag className="w-10 h-10 text-gray-400 mx-auto mb-2" />
                        <p className="text-sm font-bold text-gray-700">
                          Aún no hay pedidos registrados
                        </p>
                        <p className="text-xs text-gray-500 mt-1">
                          Cuando un cliente confirme un diseño desde la tienda, aparecerá aquí con
                          su archivo gráfico limpio listo para imprimir.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
                        {filteredOrders.map((ord) => {
                          const isSelected = selectedOrderDetail?.id === ord.id;
                          return (
                            <div
                              key={ord.id}
                              onClick={() => setSelectedOrderDetail(ord)}
                              className={`p-3.5 rounded-xl border cursor-pointer transition flex items-center justify-between gap-3 ${
                                isSelected
                                  ? 'border-[#626A27] bg-[#626A27]/8 ring-1 ring-[#626A27]'
                                  : 'border-gray-200 hover:border-[#626A27]/50 bg-white'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                {/* Miniatura del arte limpio (sin playera) */}
                                <div className="w-14 h-14 rounded-xl checkerboard-bg border border-gray-200 flex items-center justify-center overflow-hidden shrink-0">
                                  {ord.cleanPrintDataUrl || ord.originalImageDataUrl ? (
                                    <img
                                      src={ord.cleanPrintDataUrl || ord.originalImageDataUrl}
                                      alt={ord.folio}
                                      className="w-full h-full object-contain"
                                    />
                                  ) : (
                                    <Type className="w-5 h-5 text-gray-400" />
                                  )}
                                </div>

                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-xs font-extrabold text-[#626A27]">
                                      {ord.folio}
                                    </span>
                                    <span
                                      className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                                        ord.status === 'Pagado'
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : ord.status === 'En producción'
                                          ? 'bg-amber-100 text-amber-800'
                                          : ord.status === 'Enviado'
                                          ? 'bg-blue-100 text-blue-800'
                                          : 'bg-gray-200 text-gray-800'
                                      }`}
                                    >
                                      {ord.status}
                                    </span>
                                  </div>
                                  <p className="text-sm font-bold text-gray-900 truncate mt-0.5">
                                    {ord.customerName} · {ord.productModel} ({ord.size})
                                  </p>
                                  <p className="text-xs text-gray-500">
                                    Color: {ord.colorName} · Vista: {ord.printSide} · Cant:{' '}
                                    {ord.quantity}
                                  </p>
                                </div>
                              </div>

                              <div className="text-right shrink-0">
                                <span className="block text-sm font-extrabold text-gray-900">
                                  ${Number(ord.totalPrice).toFixed(2)}
                                </span>
                                <span className="text-[10px] text-gray-400">
                                  {new Date(ord.createdAt).toLocaleDateString('es-MX')}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Detalle del pedido seleccionado y descarga de artes limpios */}
                  <div className="lg:col-span-5 bg-white rounded-2xl border border-[#626A27]/20 p-4 sm:p-5">
                    {!selectedOrderDetail ? (
                      <div className="h-full min-h-[320px] flex flex-col items-center justify-center text-center text-gray-400 p-6">
                        <Eye className="w-10 h-10 mb-2 opacity-50" />
                        <p className="text-sm font-bold text-gray-600">
                          Selecciona un pedido de la lista
                        </p>
                        <p className="text-xs mt-1">
                          Aquí podrás ver las especificaciones completas y descargar la imagen
                          original y el arte compuesto sin playera.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-2 pb-3 border-b border-gray-100">
                          <div>
                            <span className="text-xs font-extrabold text-[#986939]">
                              {selectedOrderDetail.folio}
                            </span>
                            <h3 className="text-lg font-extrabold text-gray-900">
                              {selectedOrderDetail.customerName}
                            </h3>
                            <p className="text-xs text-gray-500">
                              Tel: {selectedOrderDetail.customerPhone} ·{' '}
                              WhatsApp: {selectedOrderDetail.customerWhatsapp || 'No proporcionado'} ·{' '}
                              {new Date(selectedOrderDetail.createdAt).toLocaleString('es-MX')}
                            </p>
                          </div>
                          <button
                            onClick={() => handleDeleteOrder(selectedOrderDetail.id)}
                            className="p-2 text-red-600 hover:bg-red-50 rounded-xl transition"
                            title="Eliminar pedido"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Selector de estado del pedido */}
                        <div>
                          <label className="block text-[11px] font-extrabold uppercase text-gray-500 mb-1">
                            Estado del pedido
                          </label>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                            {['Pendiente de pago', 'Pagado', 'En producción', 'Enviado'].map(
                              (st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() =>
                                    handleUpdateOrderStatus(selectedOrderDetail.id, st)
                                  }
                                  className={`py-1.5 px-2 rounded-lg text-[11px] font-bold border transition ${
                                    selectedOrderDetail.status === st
                                      ? 'bg-[#626A27] text-white border-[#626A27]'
                                      : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-gray-100'
                                  }`}
                                >
                                  {st}
                                </button>
                              )
                            )}
                          </div>
                        </div>

                        {selectedOrderDetail.items?.length > 0 && (
                          <div className="p-3.5 rounded-xl bg-[#FAF9F5] border border-gray-200 space-y-2">
                            <h4 className="text-xs font-extrabold uppercase tracking-wider text-gray-700">
                              Prendas del pedido
                            </h4>
                            {selectedOrderDetail.items.map((item, index) => (
                              <div
                                key={item.id || index}
                                className="rounded-lg bg-white border border-gray-200 p-3 text-xs"
                              >
                                <strong className="block text-gray-900">
                                  {index + 1}. {item.productModel} - {item.productName}
                                </strong>
                                <span className="text-gray-600">
                                  {item.colorName} · Talla {item.size} · Cantidad {item.quantity}
                                </span>
                                <span className="block text-[#626A27] font-bold mt-1">
                                  ${Number(item.productTotal).toFixed(2)} MXN
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {/* Especificaciones técnicas de la prenda */}
                        <div className="p-3.5 rounded-xl bg-[#FAF9F5] border border-gray-200 text-xs space-y-1.5">
                          <div className="flex justify-between">
                            <span className="text-gray-500">Modelo / Prenda:</span>
                            <span className="font-bold text-gray-900 text-right">
                              {selectedOrderDetail.productModel} -{' '}
                              {selectedOrderDetail.productName}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-500">Color de prenda:</span>
                            <span className="font-bold text-gray-900 flex items-center gap-1.5">
                              <span
                                className="w-3 h-3 rounded-full border border-gray-300"
                                style={{ backgroundColor: selectedOrderDetail.colorHex }}
                              />
                              {selectedOrderDetail.colorName}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-500">Talla y Cantidad:</span>
                            <span className="font-bold text-gray-900">
                              {selectedOrderDetail.size} × {selectedOrderDetail.quantity} pza(s)
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-500">Posición de impresión:</span>
                            <span className="font-extrabold text-[#626A27]">
                              {selectedOrderDetail.printSide} ({selectedOrderDetail.printAreaMax})
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-gray-500">Área máxima:</span>
                            <span className="font-bold text-gray-900">
                              {selectedOrderDetail.printWidthCm} ×{' '}
                              {selectedOrderDetail.printHeightCm} cm
                            </span>
                          </div>
                          {selectedOrderDetail.designWidthCm && (
                            <div className="flex justify-between">
                              <span className="text-gray-500">Tamaño real del diseño:</span>
                              <span className="font-bold text-gray-900">
                                {Number(selectedOrderDetail.designWidthCm).toFixed(1)} ×{' '}
                                {Number(selectedOrderDetail.designHeightCm).toFixed(1)} cm
                              </span>
                            </div>
                          )}
                          {selectedOrderDetail.imageWidthCm && (
                            <div className="flex justify-between">
                              <span className="text-gray-500">Tamaño de imagen:</span>
                              <span className="font-bold text-gray-900">
                                {Number(selectedOrderDetail.imageWidthCm).toFixed(1)} ×{' '}
                                {Number(selectedOrderDetail.imageHeightCm).toFixed(1)} cm
                              </span>
                            </div>
                          )}
                          {selectedOrderDetail.textWidthCm && (
                            <div className="flex justify-between">
                              <span className="text-gray-500">Ancho del texto:</span>
                              <span className="font-bold text-gray-900">
                                {Number(selectedOrderDetail.textWidthCm).toFixed(1)} cm
                              </span>
                            </div>
                          )}
                          {selectedOrderDetail.pngWidthPx && (
                            <div className="flex justify-between">
                              <span className="text-gray-500">PNG 300 DPI:</span>
                              <span className="font-bold text-gray-900">
                                {selectedOrderDetail.pngWidthPx} ×{' '}
                                {selectedOrderDetail.pngHeightPx} px
                              </span>
                            </div>
                          )}
                          {selectedOrderDetail.customText && (
                            <div className="flex justify-between">
                              <span className="text-gray-500">Texto incluido:</span>
                              <span className="font-bold text-gray-900">
                                "{selectedOrderDetail.customText}"
                              </span>
                            </div>
                          )}
                          {selectedOrderDetail.extraTextLayers?.length > 0 && (
                            <div className="pt-1 border-t border-gray-200">
                              <span className="text-gray-500 block">
                                Textos adicionales:
                              </span>
                              {selectedOrderDetail.extraTextLayers.map((layer, index) => (
                                <span key={layer.id || index} className="block font-semibold text-gray-800">
                                  {index + 1}. "{layer.text}"
                                </span>
                              ))}
                            </div>
                          )}
                          {selectedOrderDetail.customerNotes && (
                            <div className="pt-1 border-t border-gray-200">
                              <span className="text-gray-500 block">Notas del cliente:</span>
                              <span className="font-semibold text-gray-800">
                                {selectedOrderDetail.customerNotes}
                              </span>
                            </div>
                          )}
                          {selectedOrderDetail.deliveryAddress && (
                            <div className="pt-1 border-t border-gray-200">
                              <span className="text-gray-500 block">Entrega a domicilio:</span>
                              <span className="font-semibold text-gray-800">
                                {selectedOrderDetail.deliveryService} (
                                {selectedOrderDetail.deliveryDays}) · $
                                {Number(selectedOrderDetail.deliveryCost).toFixed(2)} MXN
                              </span>
                              <span className="block text-gray-700 mt-1">
                                {selectedOrderDetail.deliveryAddress.street}{' '}
                                {selectedOrderDetail.deliveryAddress.exteriorNumber}
                                {selectedOrderDetail.deliveryAddress.interiorNumber
                                  ? ` Int. ${selectedOrderDetail.deliveryAddress.interiorNumber}`
                                  : ''}
                                , {selectedOrderDetail.deliveryAddress.colony}, C.P.{' '}
                                {selectedOrderDetail.deliveryAddress.postalCode},{' '}
                                {selectedOrderDetail.deliveryAddress.city},{' '}
                                {selectedOrderDetail.deliveryAddress.state}
                              </span>
                            </div>
                          )}
                          <div className="pt-1.5 border-t border-gray-200 flex justify-between text-sm font-extrabold text-[#626A27]">
                            <span>Total a cobrar:</span>
                            <span>${Number(selectedOrderDetail.totalPrice).toFixed(2)} MXN</span>
                          </div>
                        </div>

                        {/* ARCHIVOS DE IMPRESIÓN LIMPIOS (SIN PLAYERA) */}
                        <div className="space-y-3">
                          <h4 className="text-xs font-extrabold uppercase tracking-wider text-gray-700">
                            Archivos para Producción (Sin Playera)
                          </h4>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {/* 1. Arte final compuesto (PNG Transparente listo para DTF/Serigrafía) */}
                            {selectedOrderDetail.cleanPrintDataUrl && (
                              <div className="border border-gray-200 rounded-xl p-2.5 flex flex-col justify-between bg-white">
                                <div>
                                  <span className="text-[11px] font-bold text-[#626A27] block mb-1.5">
                                    1. Arte Compuesto (PNG Transparente)
                                  </span>
                                  <div className="h-32 rounded-lg checkerboard-bg flex items-center justify-center overflow-hidden border border-gray-100">
                                    <img
                                      src={selectedOrderDetail.cleanPrintDataUrl}
                                      alt="Arte listo para imprimir"
                                      className="max-h-full max-w-full object-contain"
                                    />
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadDataUrl(
                                      selectedOrderDetail.cleanPrintDataUrl,
                                      `${selectedOrderDetail.folio}_ARTE_IMPRESION_${selectedOrderDetail.printSide}.png`
                                    )
                                  }
                                  className="mt-2.5 w-full py-2 px-3 rounded-lg bg-[#626A27] hover:bg-[#51581f] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Descargar Arte PNG</span>
                                </button>
                              </div>
                            )}

                            {/* 2. Archivo original subido por el cliente */}
                            {selectedOrderDetail.originalImageDataUrl && (
                              <div className="border border-gray-200 rounded-xl p-2.5 flex flex-col justify-between bg-white">
                                <div>
                                  <span className="text-[11px] font-bold text-[#986939] block mb-1.5 truncate">
                                    2. Original: {selectedOrderDetail.originalImageName}
                                  </span>
                                  <div className="h-32 rounded-lg checkerboard-bg flex items-center justify-center overflow-hidden border border-gray-100">
                                    <img
                                      src={selectedOrderDetail.originalImageDataUrl}
                                      alt="Archivo original"
                                      className="max-h-full max-w-full object-contain"
                                    />
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    downloadDataUrl(
                                      selectedOrderDetail.originalImageDataUrl,
                                      `${selectedOrderDetail.folio}_ORIGINAL_${
                                        selectedOrderDetail.originalImageName || 'imagen.png'
                                      }`
                                    )
                                  }
                                  className="mt-2.5 w-full py-2 px-3 rounded-lg bg-[#986939] hover:bg-[#82582e] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Descargar Original</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* ------------------------------------------------------------
                  ADMIN TAB 2: LISTA DE PRECIOS BASE MODIFICABLE
                 ------------------------------------------------------------ */}
              {adminTab === 'prices' && (
                <div className="bg-white rounded-2xl border border-[#626A27]/20 p-4 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-gray-100">
                    <div>
                      <h2 className="font-brand-italic text-xl font-extrabold text-[#1E2019]">
                        Lista de Precios Base por Modelo
                      </h2>
                      <p className="text-xs text-gray-500">
                        Modifica el costo base de cada modelo. La tienda aplicará automáticamente el{' '}
                        <strong>+{storeConfig.markupPercent}%</strong> de margen y{' '}
                        <strong>+${storeConfig.xxlExtra}.00 MXN</strong> extra en tallas 2XL/XXL.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleRefreshAdminPrices}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-300 text-xs font-bold text-gray-700 hover:bg-gray-50 transition"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Actualizar</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleResetDefaultPrices}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-300 text-xs font-bold text-gray-700 hover:bg-gray-50 transition"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Restaurar valores</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveAdminPrices}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#626A27] hover:bg-[#51581f] text-white text-xs font-bold shadow-sm transition"
                      >
                        <Save className="w-4 h-4" />
                        <span>Guardar Precios</span>
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[960px] text-left border-collapse">
                      <thead>
                        <tr className="border-b border-gray-200 text-[11px] font-extrabold uppercase text-gray-500 bg-[#FAF9F5]">
                          <th className="py-3 px-3">Modelo</th>
                          <th className="py-3 px-3">Descripción / Corte</th>
                          <th className="py-3 px-3">Composición</th>
                          <th className="py-3 px-3 min-w-[12rem]">Precio Base ($ MXN)</th>
                          <th className="py-3 px-3 min-w-[10rem] text-right whitespace-nowrap">
                            Precio Público (+{storeConfig.markupPercent}%)
                          </th>
                          <th className="py-3 px-3 min-w-[10rem] text-right whitespace-nowrap">
                            Precio 2XL (+${storeConfig.xxlExtra})
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-xs sm:text-sm">
                        {CATALOG_PRODUCTS.map((prod) => {
                          const draftVal = Number(draftPrices[prod.id] ?? prod.defaultBasePrice);
                          const calcPublic = Math.round(
                            draftVal * (1 + Number(storeConfig.markupPercent || 25) / 100)
                          );
                          const hasXXL = prod.sizes.some((s) =>
                            s.label.toUpperCase().includes('XXL')
                          );
                          const calc2XL = hasXXL
                            ? calcPublic + Number(storeConfig.xxlExtra || 20)
                            : null;

                          return (
                            <tr key={prod.id} className="hover:bg-[#FAF9F5]/80">
                              <td className="py-2.5 px-3 font-extrabold text-[#626A27]">
                                {prod.model}
                              </td>
                              <td className="py-2.5 px-3">
                                <p className="font-bold text-gray-900">{prod.name}</p>
                                <span className="text-[11px] text-gray-500">
                                  {prod.cut} · Calidad {prod.quality}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-xs text-gray-600">
                                {prod.composition}
                              </td>
                              <td className="py-2.5 px-3 min-w-[12rem]">
                                <div className="relative">
                                  <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-xs">
                                    $
                                  </span>
                                  <input
                                    type="number"
                                    min="1"
                                    step="1"
                                    value={draftVal}
                                    onChange={(e) =>
                                      setDraftPrices((prev) => ({
                                        ...prev,
                                        [prod.id]: Number(e.target.value)
                                      }))
                                    }
                                    className="w-full min-w-[9rem] pl-6 pr-2 py-2 rounded-lg border border-gray-300 font-bold text-gray-900 focus:outline-none focus:border-[#626A27]"
                                  />
                                </div>
                              </td>
                              <td className="py-2.5 px-3 min-w-[10rem] text-right font-extrabold text-gray-900 whitespace-nowrap">
                                ${calcPublic.toFixed(2)}
                              </td>
                              <td className="py-2.5 px-3 min-w-[10rem] text-right font-bold text-[#986939] whitespace-nowrap">
                                {calc2XL ? `$${calc2XL.toFixed(2)}` : 'N/A'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* ------------------------------------------------------------
                  ADMIN TAB 3: CONFIGURACIÓN GENERAL DE LA TIENDA
                 ------------------------------------------------------------ */}
              {adminTab === 'settings' && (
                <div className="max-w-xl bg-white rounded-2xl border border-[#626A27]/20 p-5 sm:p-6">
                  <h2 className="font-brand-italic text-xl font-extrabold text-[#1E2019] mb-4">
                    Configuración de Tienda y WhatsApp
                  </h2>

                  <form onSubmit={handleSaveAdminSettings} className="space-y-4">
                    <div>
                      <label className="block text-xs font-bold uppercase text-gray-700 mb-1">
                        Número de WhatsApp para recibir pedidos (10 dígitos)
                      </label>
                      <input
                        type="text"
                        value={draftConfig.whatsappNumber || ''}
                        onChange={(e) =>
                          setDraftConfig((p) => ({ ...p, whatsappNumber: e.target.value }))
                        }
                        className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm font-semibold focus:outline-none focus:border-[#626A27]"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-bold uppercase text-gray-700 mb-1">
                          Porcentaje de ganancia (%)
                        </label>
                        <input
                          type="number"
                          value={draftConfig.markupPercent ?? 25}
                          onChange={(e) =>
                            setDraftConfig((p) => ({
                              ...p,
                              markupPercent: Number(e.target.value)
                            }))
                          }
                          className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm font-semibold focus:outline-none focus:border-[#626A27]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-bold uppercase text-gray-700 mb-1">
                          Cargo extra talla 2XL ($ MXN)
                        </label>
                        <input
                          type="number"
                          value={draftConfig.xxlExtra ?? 20}
                          onChange={(e) =>
                            setDraftConfig((p) => ({ ...p, xxlExtra: Number(e.target.value) }))
                          }
                          className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm font-semibold focus:outline-none focus:border-[#626A27]"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="w-full py-2.5 rounded-xl bg-[#626A27] hover:bg-[#51581f] text-white font-bold text-sm flex items-center justify-center gap-2 transition"
                    >
                      <Save className="w-4 h-4" />
                      <span>Guardar Configuración</span>
                    </button>
                  </form>
                </div>
              )}
            </div>
          )}
        </main>
      )}

      {/* ====================================================================
          MODAL DE DETALLES Y TABLA DE MEDIDAS DEL PRODUCTO
         ==================================================================== */}
      {showDetailsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowDetailsModal(false)}
        >
          <div
            className="bg-white rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-[#626A27]/20 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 bg-white py-1">
              <div>
                <span className="px-2.5 py-0.5 rounded bg-[#626A27] text-white text-xs font-extrabold">
                  Modelo {selectedProduct.model}
                </span>
                <h3 className="font-brand-italic text-xl font-extrabold text-[#1E2019] mt-1">
                  {selectedProduct.name}
                </h3>
              </div>
              <button
                onClick={() => setShowDetailsModal(false)}
                className="p-2 rounded-lg hover:bg-gray-100 text-gray-500 shrink-0"
                aria-label="Cerrar detalles"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {REAL_PRODUCT_PHOTOS[selectedProduct.id] && (
              <div className="rounded-xl overflow-hidden border border-gray-200 bg-[#FAF9F5]">
                <img
                  src={REAL_PRODUCT_PHOTOS[selectedProduct.id]}
                  alt={`Foto completa de ${selectedProduct.name}`}
                  className="w-full max-h-[70vh] object-contain"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 text-xs bg-[#FAF9F5] p-3.5 rounded-xl border border-gray-200">
              <div>
                <span className="text-gray-500 block">Composición:</span>
                <strong className="text-gray-900">{selectedProduct.composition}</strong>
              </div>
              <div>
                <span className="text-gray-500 block">Peso y Tejido:</span>
                <strong className="text-gray-900">
                  {selectedProduct.weight} · {selectedProduct.fabric}
                </strong>
              </div>
              <div>
                <span className="text-gray-500 block">Corte / Calidad:</span>
                <strong className="text-gray-900">
                  {selectedProduct.cut} · {selectedProduct.quality}
                </strong>
              </div>
              <div>
                <span className="text-gray-500 block">Área máxima impresión:</span>
                <strong className="text-[#626A27]">
                  Frente: {selectedProduct.printAreaFront} / Atrás: {selectedProduct.printAreaBack}
                </strong>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-gray-700 mb-2">
                Guía de Tallas y Especificaciones (Ancho × Largo)
              </h4>
              <SizeGuideTable product={selectedProduct} />
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          MODAL DE CONFIRMACIÓN DE PEDIDO Y ENVÍO POR WHATSAPP
         ==================================================================== */}
      {showCheckoutModal && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            setShowCheckoutModal(false);
            setLastCreatedOrder(null);
          }}
        >
          <div
            className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-[#626A27]/25 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-2 bg-white py-1">
              <div>
                <h3 className="font-brand-italic text-2xl font-extrabold text-[#1E2019]">
                  Confirmar Pedido
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Guardaremos tu archivo de impresión en alta resolución en nuestro sistema y
                  abriremos WhatsApp para confirmar y coordinar el pago.
                </p>
              </div>
              <button
                onClick={() => {
                  setShowCheckoutModal(false);
                  setLastCreatedOrder(null);
                }}
                className="p-2 rounded-lg hover:bg-gray-100 text-gray-500 shrink-0"
                aria-label="Cerrar confirmación"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!lastCreatedOrder ? (
              <form onSubmit={handleConfirmOrderAndWhatsApp} className="space-y-3.5">
                <div className="p-3.5 rounded-xl bg-[#FAF9F5] border border-gray-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-sm font-extrabold text-[#1E2019]">
                      Prendas en el pedido ({cartItems.length})
                    </h4>
                    <button
                      type="button"
                      onClick={() => setShowCheckoutModal(false)}
                      className="text-xs font-bold text-[#626A27] hover:underline"
                    >
                      Añadir otra prenda
                    </button>
                  </div>

                  {cartItems.map((item, index) => (
                    <div
                      key={item.id}
                      className="rounded-lg bg-white border border-gray-200 p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <strong className="block text-gray-900">
                            {index + 1}. {item.productModel} - {item.productName}
                          </strong>
                          <span className="text-gray-600">
                            {item.colorName} · Talla {item.size} · Cantidad {item.quantity}
                          </span>
                          <span className="block text-[#626A27] font-bold mt-1">
                            ${item.productTotal.toFixed(2)} MXN
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleEditCartItem(item)}
                            className="px-2 py-1 rounded-md bg-[#626A27]/10 text-[#626A27] font-bold"
                          >
                            Cambiar diseño
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setCartItems((prev) =>
                                prev.filter((cartItem) => cartItem.id !== item.id)
                              )
                            }
                            className="p-1.5 rounded-md text-red-600 hover:bg-red-50"
                            aria-label="Eliminar prenda"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">
                      Nombre *
                    </label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Ej. Carlos"
                      className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">
                      Apellido *
                    </label>
                    <input
                      type="text"
                      required
                      value={customerLastName}
                      onChange={(e) => setCustomerLastName(e.target.value)}
                      placeholder="Ej. Mendoza"
                      className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">
                      Teléfono *
                    </label>
                    <input
                      type="tel"
                      required
                      inputMode="tel"
                      pattern="[0-9]{10}"
                      minLength={10}
                      maxLength={10}
                      value={customerPhone}
                      onChange={(e) =>
                        setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))
                      }
                      placeholder="Ej. 999 123 4567"
                      title="Ingresa exactamente 10 dígitos"
                      className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 mb-1">
                      WhatsApp *
                    </label>
                    <input
                      type="tel"
                      required
                      inputMode="tel"
                      pattern="[0-9]{10}"
                      minLength={10}
                      maxLength={10}
                      value={customerWhatsapp}
                      onChange={(e) =>
                        setCustomerWhatsapp(e.target.value.replace(/\D/g, '').slice(0, 10))
                      }
                      placeholder="Ej. 999 123 4567"
                      title="Ingresa exactamente 10 dígitos"
                      className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-gray-200">
                  <h4 className="text-sm font-extrabold text-[#1E2019] mb-3">
                    Selecciona el servicio de paquetería
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {DELIVERY_SERVICES.map((service) => (
                      <label
                        key={service.id}
                        className={`cursor-pointer rounded-xl border p-3.5 transition ${
                          deliveryService === service.id
                            ? 'border-[#626A27] bg-[#626A27]/10'
                            : 'border-gray-200 hover:border-[#626A27]/50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="deliveryService"
                          value={service.id}
                          checked={deliveryService === service.id}
                          onChange={(e) => setDeliveryService(e.target.value)}
                          className="sr-only"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <strong className="block text-sm text-[#1E2019]">
                              {service.name}
                            </strong>
                            <span className="text-xs text-gray-500">{service.days}</span>
                          </div>
                          <strong className="text-lg text-[#986939]">
                            ${service.price.toFixed(2)}
                          </strong>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-gray-200">
                  <h4 className="text-sm font-extrabold text-[#1E2019] mb-3">
                    Datos de entrega a domicilio
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-gray-700 mb-1">
                        Calle / Avenida *
                      </label>
                      <input
                        type="text"
                        required
                        value={deliveryAddress.street}
                        onChange={(e) =>
                          setDeliveryAddress((p) => ({ ...p, street: e.target.value }))
                        }
                        className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">
                        Número Exterior *
                      </label>
                      <input
                        type="text"
                        required
                        value={deliveryAddress.exteriorNumber}
                        onChange={(e) =>
                          setDeliveryAddress((p) => ({
                            ...p,
                            exteriorNumber: e.target.value
                          }))
                        }
                        className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">
                        Número Interior
                      </label>
                      <input
                        type="text"
                        value={deliveryAddress.interiorNumber}
                        onChange={(e) =>
                          setDeliveryAddress((p) => ({
                            ...p,
                            interiorNumber: e.target.value
                          }))
                        }
                        className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">
                        Colonia *
                      </label>
                      <input
                        type="text"
                        required
                        value={deliveryAddress.colony}
                        onChange={(e) =>
                          setDeliveryAddress((p) => ({ ...p, colony: e.target.value }))
                        }
                        className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">
                        Código Postal *
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]{5}"
                        minLength={5}
                        maxLength={5}
                        required
                        value={deliveryAddress.postalCode}
                        onChange={(e) =>
                          setDeliveryAddress((p) => ({
                            ...p,
                            postalCode: e.target.value.replace(/\D/g, '').slice(0, 5)
                          }))
                        }
                        className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">
                        Estado *
                      </label>
                      <input
                        type="text"
                        required
                        value={deliveryAddress.state}
                        onChange={(e) =>
                          setDeliveryAddress((p) => ({ ...p, state: e.target.value }))
                        }
                        className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 mb-1">
                        Ciudad *
                      </label>
                      <input
                        type="text"
                        required
                        value={deliveryAddress.city}
                        onChange={(e) =>
                          setDeliveryAddress((p) => ({ ...p, city: e.target.value }))
                        }
                        className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Notas adicionales (opcional)
                  </label>
                  <input
                    type="text"
                    value={customerNotes}
                    onChange={(e) => setCustomerNotes(e.target.value)}
                    placeholder="Ej. Entrega en Mérida / envío nacional..."
                    className="w-full rounded-xl border border-gray-300 px-3.5 py-2 text-sm focus:outline-none focus:border-[#626A27]"
                  />
                </div>

                {/* Resumen compacto */}
                <div className="p-3 rounded-xl bg-[#FAF9F5] border border-gray-200 text-xs space-y-1">
                  <div className="flex justify-between">
                    <span className="text-gray-500">Prendas:</span>
                    <strong className="text-gray-900">
                      {cartItems.length} modelo(s) ·{' '}
                      {cartItems.reduce((sum, item) => sum + Number(item.quantity || 0), 0)} pza(s)
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-500">Entrega:</span>
                    <strong className="text-gray-900">
                      {
                        DELIVERY_SERVICES.find((service) => service.id === deliveryService)?.name
                      }{' '}
                      · $
                      {
                        DELIVERY_SERVICES.find((service) => service.id === deliveryService)
                          ?.price
                      }
                    </strong>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-gray-200 text-sm font-extrabold text-[#986939]">
                    <span>Total a pagar:</span>
                    <span>
                      $
                      {(
                        cartItems.reduce(
                          (sum, item) => sum + Number(item.productTotal || 0),
                          0
                        ) +
                        (DELIVERY_SERVICES.find((service) => service.id === deliveryService)
                          ?.price || 0)
                      ).toFixed(2)}{' '}
                      MXN
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-[#986939]/30 bg-[#986939]/5 p-3 text-[11px] leading-relaxed text-gray-600">
                  <p className="font-extrabold text-[#986939] mb-1">Política de reposiciones</p>
                  <p>
                    Únicamente se realizarán reposiciones de la mercancía por producto dañado o
                    defectuoso, producto mal suministrado y fallas imputables a los trabajadores.
                    No se hacen devoluciones por errores cometidos por los consumidores en el diseño,
                    la cantidad y las tallas seleccionadas.
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={
                    isSubmittingOrder ||
                    cartItems.length === 0 ||
                    (Boolean(supabase) && (isPublicStoreDataLoading || publicStoreDataError))
                  }
                  className="w-full py-3 rounded-full bg-[#626A27] hover:bg-[#51581f] disabled:opacity-60 text-white font-extrabold text-sm shadow-md flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <MessageCircle className="w-5 h-5 text-[#C5CE2B]" />
                  <span>
                    {isSubmittingOrder
                      ? 'Guardando diseño en base de datos...'
                      : cartItems.length === 0
                        ? 'Añade al menos una prenda'
                        : 'Guardar Diseño y Enviar a WhatsApp'}
                  </span>
                </button>
              </form>
            ) : (
              /* Pantalla de éxito tras guardar en BD y abrir WhatsApp */
              <div className="text-center py-3 space-y-3">
                <div className="w-14 h-14 rounded-full bg-[#C5CE2B]/30 text-[#626A27] flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <div>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#1E2019] text-[#C5CE2B] text-xs font-extrabold">
                    Folio: {lastCreatedOrder.folio}
                  </span>
                  <h4 className="text-lg font-extrabold text-gray-900 mt-2">
                    ¡Diseño guardado con éxito!
                  </h4>
                  <p className="text-xs text-gray-600 mt-1">
                    Tu archivo gráfico limpio ya está registrado en nuestro sistema con las
                    especificaciones de tu pedido. Completa el envío del mensaje en WhatsApp para
                    confirmar tu pago.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setShowCheckoutModal(false);
                    setLastCreatedOrder(null);
                    setCartItems([]);
                  }}
                  className="w-full py-2.5 rounded-xl bg-[#986939] text-white font-bold text-sm"
                >
                  Volver al Personalizador
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Footer discreto */}
      <footer className="border-t border-gray-200 bg-white py-4 px-4 mt-8">
        <div className="max-w-[1440px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-gray-500">
          <div className="flex items-center gap-2">
            <span className="font-brand-italic font-extrabold text-sm text-[#626A27]">
              EL PERRO MALIX
            </span>
            <span>· Playeras y Sudaderas Personalizadas</span>
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-4">
            {isPublicStoreDataLoading || publicStoreDataError ? (
              <span>
                WhatsApp de atención:{' '}
                {isPublicStoreDataLoading ? 'Cargando...' : 'No disponible'}
              </span>
            ) : (
              <a
                href={`https://wa.me/${(() => {
                  const phone = String(effectiveWhatsappNumber).replace(/\D/g, '');
                  return phone.length === 10 ? `52${phone}` : phone;
                })()}`}
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-[#626A27] hover:underline"
              >
                Pedidos y atención directa por WhatsApp: {effectiveWhatsappNumber}
              </a>
            )}
            <div className="flex items-center gap-3">
              <a
                href="https://www.creatuplayera.mx/terminos-y-condiciones"
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-[#626A27] hover:underline"
              >
                Términos y condiciones
              </a>
              <a
                href="https://www.creatuplayera.mx/aviso-de-privacidad"
                target="_blank"
                rel="noopener noreferrer"
                className="font-bold text-[#626A27] hover:underline"
              >
                Aviso de privacidad
              </a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}