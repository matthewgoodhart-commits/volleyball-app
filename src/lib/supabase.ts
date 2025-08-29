// src/lib/supabase.ts
import { createClient } from '@supabase/supabase-js';

// Your project credentials (safe for a public client app)
const SUPABASE_URL = 'https://mfyyfwleyabtxsjmyimj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1meXlmd2xleWFidHhzam15aW1qIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU0NTUxMTAsImV4cCI6MjA3MTAzMTExMH0.lyaICPEsBQIjuKOrO6ms-np1rfba_Y60rvHkyCIUVK8';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
