-- Slide banners and the notice line, which the owner edits in the admin panel. Keep the places in step with banners.Places.
DO $$
BEGIN
    IF to_regclass('banners') IS NULL THEN
        CREATE TABLE banners (
            id SERIAL PRIMARY KEY,
            place TEXT NOT NULL CHECK (place IN ('home', 'mid', 'all', 'eyeglasses', 'sunglasses', 'men', 'women')),
            image_url TEXT NOT NULL CHECK (image_url <> ''),
            video_url TEXT NOT NULL DEFAULT '',
            -- The upright version for phones; empty means phones crop the wide one around the focus point.
            tall_image_url TEXT NOT NULL DEFAULT '',
            tall_video_url TEXT NOT NULL DEFAULT '',
            focus_x INTEGER NOT NULL DEFAULT 50 CHECK (focus_x BETWEEN 0 AND 100),
            focus_y INTEGER NOT NULL DEFAULT 50 CHECK (focus_y BETWEEN 0 AND 100),
            title TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL DEFAULT '',
            button TEXT NOT NULL DEFAULT '',
            link TEXT NOT NULL DEFAULT '',
            starts_on DATE,
            ends_on DATE,
            active BOOLEAN NOT NULL DEFAULT true,
            position INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CHECK (ends_on >= starts_on)
        );
        -- The first set ships with the site so the owner starts from real banners. It is added only when the table is
        -- made, so a banner the owner deletes never comes back.
        INSERT INTO banners (place, image_url, video_url, tall_image_url, tall_video_url, focus_x, focus_y, title, body, button, link, position) VALUES
            ('home', '/images/banners/film-wide.jpg', '/images/banners/film-wide.mp4', '/images/banners/film-tall.jpg', '/images/banners/film-tall.mp4', 22, 50, '', '', 'Shop all frames', '/products', 1),
            ('home', '/images/banners/shades-on.jpg', '', '', '', 53, 46, 'Sun out, shades on', 'Dark lenses, light frames.', 'Shop sunglasses', '/products?type=sunglasses', 2),
            ('home', '/images/banners/cafe.jpg', '', '', '', 56, 52, 'Class. Cafe. Repeat.', 'Everyday frames. Add your power in three steps.', 'Shop eyeglasses', '/products?type=eyeglasses', 3),
            ('home', '/images/banners/look-sharp.jpg', '', '', '', 48, 27, 'Look sharp', 'Round, square and aviator frames, ready to send.', 'Shop men', '/products?gender=men', 4),
            ('mid', '/images/banners/go-round.jpg', '', '', '', 38, 47, 'Go round', 'Big, round and easy to wear.', 'Shop round frames', '/products?shape=round', 5);
    END IF;
END $$;

-- The line above the menu; '' hides it.
ALTER TABLE store_settings ADD COLUMN IF NOT EXISTS notice TEXT NOT NULL DEFAULT 'Cash on delivery for frames, all over Bangladesh' CHECK (char_length(notice) <= 70);
