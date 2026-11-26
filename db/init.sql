CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Household Profile
CREATE TABLE IF NOT EXISTS household_profiles (
    user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    location_name TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    floor_level INT DEFAULT 1,
    near_main_road BOOLEAN DEFAULT FALSE,
    cooking_fuel VARCHAR(32) CHECK (cooking_fuel IN ('lpg', 'induction', 'biomass', 'mixed')),
    has_exhaust_fan BOOLEAN DEFAULT FALSE,
    budget_tier VARCHAR(24) CHECK (budget_tier IN ('zero_cost', 'diy_low_cost', 'appliance_ready')),
    vulnerable_members JSONB DEFAULT '[]', -- e.g. ["child", "elderly", "asthma_sensitivity"]
    primary_commute_mode VARCHAR(32),
    commute_distance_km DOUBLE PRECISION DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Verified Knowledge Base (WHO / CPCB / DIY IAQ Guides)
CREATE TABLE IF NOT EXISTS knowledge_chunks (
    id SERIAL PRIMARY KEY,
    source_title TEXT NOT NULL,
    category VARCHAR(32) NOT NULL, -- 'iaq_zero_cost', 'iaq_diy', 'mask_guide', 'health_advisory'
    content TEXT NOT NULL,
    embedding VECTOR(384) -- Matches BAAI/bge-small-en-v1.5
);

-- 3. Community Clean Air Shelters & Hotspot Reports
CREATE TABLE IF NOT EXISTS community_pins (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pin_type VARCHAR(24) CHECK (pin_type IN ('clean_air_shelter', 'smoke_hotspot', 'carpool_route')),
    title TEXT NOT NULL,
    description TEXT,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    upvotes INT DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ -- Hotspot pins auto-expire after 24h
);

CREATE INDEX IF NOT EXISTS idx_community_pins_type_expires
    ON community_pins (pin_type, expires_at);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_category
    ON knowledge_chunks (category);
