-- Frame shapes: a main frame may have several shapes from a fixed list; the shop's shape tiles take their picture
-- from frame_shapes, where an empty image_url means the site's own drawing. Keep the list in step with catalog.FrameShapes.
ALTER TABLE products ADD COLUMN IF NOT EXISTS shapes TEXT[] NOT NULL DEFAULT '{}';
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_shapes_known') THEN
        ALTER TABLE products ADD CONSTRAINT products_shapes_known
            CHECK (shapes <@ ARRAY['round', 'oval', 'rectangle', 'square', 'cat_eye', 'aviator', 'geometric', 'wayfarer']::text[]);
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS frame_shapes (
    shape TEXT PRIMARY KEY CHECK (shape IN ('round', 'oval', 'rectangle', 'square', 'cat_eye', 'aviator', 'geometric', 'wayfarer')),
    -- Only our own uploads, like product photos, so a tile never loads an outside address.
    image_url TEXT NOT NULL DEFAULT '' CHECK (image_url = '' OR (image_url LIKE '/uploads/products/%' AND char_length(image_url) <= 300)),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- A separate picture for the Sunglasses tab, independent of image_url; "" means the site's drawing.
ALTER TABLE frame_shapes ADD COLUMN IF NOT EXISTS sunglass_image_url TEXT NOT NULL DEFAULT ''
    CHECK (sunglass_image_url = '' OR (sunglass_image_url LIKE '/uploads/products/%' AND char_length(sunglass_image_url) <= 300));
INSERT INTO frame_shapes (shape)
VALUES ('round'), ('oval'), ('rectangle'), ('square'), ('cat_eye'), ('aviator'), ('geometric'), ('wayfarer')
ON CONFLICT (shape) DO NOTHING;

-- Shape pictures show on the home page, so picture changes are in the audit log (022).
DROP TRIGGER IF EXISTS audit_frame_shapes ON frame_shapes;
CREATE TRIGGER audit_frame_shapes AFTER UPDATE ON frame_shapes
    FOR EACH ROW EXECUTE FUNCTION audit_change('shape', 'image_url', 'sunglass_image_url');
