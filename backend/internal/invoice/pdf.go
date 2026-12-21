package invoice

import (
	_ "embed"
	"fmt"
	"strconv"
	"strings"

	"bongkey/backend/internal/orders"
	"github.com/signintech/gopdf"
)

//go:embed fonts/HindSiliguri-Regular.ttf
var invoiceFont []byte

// logoPNG is the website header logo (BrandLogo: the round "b" monogram, BONGKEY and "see life clearly"),
// drawn at 4x on a transparent background (761 x 256 px).
//
//go:embed logo.png
var logoPNG []byte

// Shop is the store contact printed under the logo; an empty field is left out.
type Shop struct {
	Website string
	Phone   string
}

// Render builds a private invoice from accepted order and item snapshots.
func Render(order orders.AdminDetail, shop Shop) ([]byte, error) {
	if order.InvoiceNumber == "" || len(order.Items) == 0 {
		return nil, fmt.Errorf("invoice snapshot incomplete")
	}
	d, err := newDoc("INVOICE", order.InvoiceNumber, shop)
	if err != nil {
		return nil, err
	}
	d.header([][2]string{
		{"Invoice no.", order.InvoiceNumber},
		{"Issued", readableDate(order.InvoiceIssuedAt)},
		{"Order no.", order.OrderNumber},
		{"Order date", readableDate(order.CreatedAt)},
	})
	d.parties(order)
	d.items(order.Items)

	balance := max(0, order.Total-order.AmountPaid)
	due := max(0, order.AdvanceRequired-order.AmountPaid)
	rows := append(d.sumRows(order), totalRow{"Paid", taka(order.AmountPaid), false}, totalRow{"Balance due", taka(balance), balance > 0})
	// Paid is what the owner recorded as received; any balance is collected on delivery unless an advance is still due.
	badge := "PAID IN FULL"
	switch {
	case due > 0:
		badge = "PAY " + taka(due) + " BY BKASH BEFORE WE CONFIRM"
	case balance > 0:
		badge = "PAY " + taka(balance) + " ON DELIVERY"
	}
	d.totals(rows, badge)
	d.notes(order.Tracking)
	return d.finish()
}

// Customer-facing words for the stored payment values; the invoice is read by customers, not developers.
var (
	paymentMethodLabel = map[string]string{"cash_on_delivery": "Cash on delivery", "advance": "Paid before delivery (bKash)"}
	paymentStatusLabel = map[string]string{"unpaid": "Not paid yet", "advance_due": "Payment due", "advance_received": "Payment received"}
	lensPowerLabel     = map[string]string{"with_power": "With power (prescription)", "no_power": "Without power"}
)

// label returns the readable word for value, or value itself if it has none.
func label(labels map[string]string, value string) string {
	if word, ok := labels[value]; ok {
		return word
	}
	return value
}

// couponLabel names the coupon next to the discount, as in "Discount (EID10)"; empty without a coupon.
func couponLabel(code string) string {
	if code == "" {
		return ""
	}
	return " (" + code + ")"
}

// taka formats whole taka the way the shop does (en-BD grouping): 2890 -> "৳ 2,890", 125000 -> "৳ 1,25,000".
func taka(amount int) string {
	sign := ""
	if amount < 0 {
		sign, amount = "- ", -amount
	}
	digits := strconv.Itoa(amount)
	if len(digits) > 3 {
		head, tail := digits[:len(digits)-3], digits[len(digits)-3:]
		var groups []string
		for len(head) > 2 {
			groups = append([]string{head[len(head)-2:]}, groups...)
			head = head[:len(head)-2]
		}
		digits = strings.Join(append(append([]string{head}, groups...), tail), ",")
	}
	return sign + "৳ " + digits
}

// A4 in points, and the lines every block lines up to.
const (
	pageW   = 595.28
	pageH   = 841.89
	left    = 48.0
	right   = pageW - 48
	footTop = pageH - 70 // content stops here; the footer sits below
	// Item table columns: the name wraps inside nameW, the numbers are right-aligned to these edges.
	nameX   = left + 12
	nameW   = 250.0
	qtyR    = right - 200
	unitR   = right - 104
	amountR = right - 12
)

type rgb struct{ r, g, b uint8 }

// The palette matches the site: near-black ink, warm grey text, champagne accent, a light warm panel.
var (
	ink    = rgb{28, 28, 26}
	muted  = rgb{112, 107, 99}
	hair   = rgb{224, 219, 210}
	tint   = rgb{246, 243, 237}
	accent = rgb{163, 128, 78}
)

// doc lays out the invoice and the order slip: header, customer, item table, totals, notes and a footer on each
// page. Drawing errors are kept in err and every later call does nothing, so the layout code reads top to bottom.
type doc struct {
	pdf     *gopdf.GoPdf
	err     error
	y       float64
	title   string
	ref     string
	shop    Shop
	inTable bool
}

// newDoc starts an A4 document with the brand font loaded and the first page open.
func newDoc(title, ref string, shop Shop) (*doc, error) {
	pdf := &gopdf.GoPdf{}
	pdf.Start(gopdf.Config{PageSize: *gopdf.PageSizeA4})
	if err := pdf.AddTTFFontData("Bongkey", invoiceFont); err != nil {
		return nil, fmt.Errorf("load invoice font: %w", err)
	}
	pdf.AddPage()
	return &doc{pdf: pdf, title: title, ref: ref, shop: shop}, nil
}

// font sets the size and colour of the text drawn next.
func (d *doc) font(size float64, c rgb) {
	if d.err != nil {
		return
	}
	d.err = d.pdf.SetFont("Bongkey", "", size)
	d.pdf.SetTextColor(c.r, c.g, c.b)
}

// at draws one line of text with its top-left corner at x, y.
func (d *doc) at(x, y float64, text string) {
	if d.err != nil || text == "" {
		return
	}
	d.pdf.SetXY(x, y)
	d.err = d.pdf.Cell(nil, text)
}

// atRight draws one line of text that ends at x.
func (d *doc) atRight(x, y float64, text string) {
	d.at(x-d.width(text), y, text)
}

// label draws a small spaced-out capital heading in the accent colour.
func (d *doc) label(x, y float64, text string) {
	d.font(7.5, accent)
	if d.err == nil {
		d.err = d.pdf.SetCharSpacing(1.2)
	}
	d.at(x, y, text)
	if d.err == nil {
		d.err = d.pdf.SetCharSpacing(0)
	}
}

// width measures text in the current font.
func (d *doc) width(text string) float64 {
	if d.err != nil {
		return 0
	}
	w, err := d.pdf.MeasureTextWidth(text)
	d.err = err
	return w
}

// wrap splits text into lines that fit width in the current font, keeping at least one line.
func (d *doc) wrap(text string, width float64) []string {
	text = strings.Join(strings.Fields(text), " ")
	if d.err != nil || text == "" {
		return []string{text}
	}
	lines, err := d.pdf.SplitText(text, width)
	d.err = err
	if len(lines) == 0 {
		return []string{text}
	}
	return lines
}

// rule draws a horizontal line across the content width.
func (d *doc) rule(y float64, c rgb, width float64) {
	d.pdf.SetStrokeColor(c.r, c.g, c.b)
	d.pdf.SetLineWidth(width)
	d.pdf.Line(left, y, right, y)
}

// fill paints a plain rectangle.
func (d *doc) fill(x, y, w, h float64, c rgb) {
	d.pdf.SetFillColor(c.r, c.g, c.b)
	d.pdf.RectFromUpperLeftWithStyle(x, y, w, h, "F")
}

// ensure moves to a new page when the next block of height h would run into the footer.
func (d *doc) ensure(h float64) {
	if d.y+h <= footTop {
		return
	}
	d.pdf.AddPage()
	d.font(8.5, muted)
	d.at(left, 40, "BONGKEY  ·  "+d.title+" "+d.ref+"  ·  continued")
	d.rule(58, hair, 0.6)
	d.y = 74
	if d.inTable {
		d.tableHead()
	}
}

// header draws the logo and shop contact on the left, and the title with the document facts on the right.
func (d *doc) header(facts [][2]string) {
	if d.err != nil {
		return
	}
	logo, err := gopdf.ImageHolderByBytes(logoPNG)
	if err != nil {
		d.err = err
		return
	}
	d.err = d.pdf.ImageByHolder(logo, left, 46, &gopdf.Rect{W: 150, H: 150 * 256 / 761.0})
	var contact []string
	if site := strings.TrimPrefix(strings.TrimPrefix(d.shop.Website, "https://"), "http://"); site != "" {
		contact = append(contact, site)
	}
	if d.shop.Phone != "" {
		contact = append(contact, "WhatsApp "+d.shop.Phone)
	}
	d.font(8.5, muted)
	d.at(left+3, 106, strings.Join(contact, "   ·   "))

	d.font(26, ink)
	d.atRight(right, 38, d.title)
	y := 80.0
	for _, fact := range facts {
		d.font(8.5, muted)
		d.at(right-190, y, fact[0])
		d.font(9.5, ink)
		d.atRight(right, y, fact[1])
		y += 15
	}
	d.y = max(y, 120) + 10
	d.rule(d.y, accent, 1.1)
	d.y += 22
}

// parties prints who the order is for and where it goes, beside how it is being paid.
func (d *doc) parties(order orders.AdminDetail) {
	d.label(left, d.y, "BILLED TO")
	d.font(11.5, ink)
	d.at(left, d.y+14, order.CustomerName)
	y := d.y + 32
	d.font(9.5, muted)
	for _, line := range append([]string{order.CustomerPhone, order.CustomerEmail}, d.wrap(order.ShippingAddress+", "+order.City, 230)...) {
		if line != "" {
			d.at(left, y, line)
			y += 14
		}
	}

	const col = left + 300
	d.label(col, d.y, "PAYMENT")
	rows := [][2]string{
		{"Method", label(paymentMethodLabel, order.PaymentMethod)},
		{"Status", label(paymentStatusLabel, order.PaymentStatus)},
		{"Total", taka(order.Total)},
	}
	py := d.y + 16
	for _, row := range rows {
		d.font(9, muted)
		d.at(col, py, row[0])
		d.font(9.5, ink)
		d.atRight(right, py, row[1])
		py += 15
	}
	d.y = max(y, py) + 18
}

// tableHead draws the shaded column headings of the item table.
func (d *doc) tableHead() {
	d.fill(left, d.y, right-left, 24, tint)
	d.font(7.5, muted)
	d.at(nameX, d.y+8, "ITEM")
	d.atRight(qtyR, d.y+8, "QTY")
	d.atRight(unitR, d.y+8, "UNIT PRICE")
	d.atRight(amountR, d.y+8, "AMOUNT")
	d.y += 34
}

// items lists each frame with its lens on the line below; a long list continues on the next page with the headings.
func (d *doc) items(items []orders.Item) {
	d.ensure(80)
	d.tableHead()
	d.inTable = true
	for _, item := range items {
		d.font(10.5, ink)
		name := d.wrap(item.ProductName, nameW)
		height := float64(len(name))*15 + 14
		hasLens := item.LensKind != "" && item.LensKind != "none"
		if hasLens {
			height += 30
		}
		d.ensure(height + 12)

		frame := item.UnitPrice * item.Quantity
		top := d.y
		for i, line := range name {
			d.at(nameX, top+float64(i)*15, line)
		}
		d.font(10, ink)
		d.atRight(qtyR, top, strconv.Itoa(item.Quantity))
		d.atRight(unitR, top, taka(item.UnitPrice))
		d.atRight(amountR, top, taka(frame))
		y := top + float64(len(name))*15
		d.font(8.5, muted)
		d.at(nameX, y, "Frame  ·  SKU "+item.SKU)
		y += 16

		if hasLens {
			lens := item.LensName
			if lens == "" {
				lens = item.LensOption
			}
			d.font(9.5, ink)
			d.at(nameX, y, "Lens: "+lens)
			if item.LensPriceFinal {
				d.atRight(qtyR, y, strconv.Itoa(item.Quantity))
				d.atRight(unitR, y, taka(item.LensPrice))
				// The stored line total is authoritative, so the lens amount is what is left of it after the frame.
				d.atRight(amountR, y, taka(item.TotalPrice-frame))
			} else {
				d.font(9, accent)
				d.atRight(amountR, y, "Price to be confirmed")
			}
			if power := lensPowerLabel[item.LensPower]; power != "" {
				d.font(8.5, muted)
				d.at(nameX, y+14, power)
			}
			y += 30
		}
		d.y = y + 4
		d.rule(d.y, hair, 0.6)
		d.y += 12
	}
	d.inTable = false
}

// totalRow is one line of the totals block; strong rows are drawn in the accent colour.
type totalRow struct {
	name, value string
	strong      bool
}

// sumRows are the money lines shared by the invoice and the slip: subtotal, any discount, delivery and total.
func (d *doc) sumRows(order orders.AdminDetail) []totalRow {
	rows := []totalRow{{"Subtotal", taka(order.Subtotal), false}}
	if order.Discount > 0 {
		rows = append(rows, totalRow{"Discount" + couponLabel(order.CouponCode), taka(-order.Discount), false})
	}
	return append(rows, totalRow{"Delivery", taka(order.DeliveryFee), false}, totalRow{"Total", taka(order.Total), false})
}

// totals draws the money block on the right (the Total row larger, after a rule) and a status badge on the left.
func (d *doc) totals(rows []totalRow, badge string) {
	d.ensure(float64(len(rows))*20 + 50)
	const col = right - 230
	top := d.y + 4
	y := top
	for _, row := range rows {
		size, c := 10.0, muted
		if row.name == "Total" {
			y += 2
			d.pdf.SetStrokeColor(ink.r, ink.g, ink.b)
			d.pdf.SetLineWidth(0.8)
			d.pdf.Line(col, y, right, y)
			y += 12
			size, c = 13.5, ink
		}
		if row.strong {
			c = accent
		}
		d.font(size-0.5, c)
		d.at(col, y, row.name)
		d.font(size, c)
		d.atRight(right, y, row.value)
		y += size + 9
		if row.name == "Total" {
			y += 6
		}
	}

	if badge != "" {
		d.font(8.5, accent)
		w := d.width(badge)
		d.pdf.SetStrokeColor(accent.r, accent.g, accent.b)
		d.pdf.SetLineWidth(1)
		if d.err == nil {
			d.err = d.pdf.Rectangle(left, top-2, left+w+28, top+24, "D", 4, 6)
		}
		d.at(left+14, top+6, badge)
	}
	d.y = y + 18
}

// notes prints the exchange rules and where to track or ask, matching the shop's return policy page.
func (d *doc) notes(tracking orders.Tracking) {
	lines := []string{
		fmt.Sprintf("Change of mind: exchange sunglasses or a frame without lenses within %d days of delivery. Send it back first.", tracking.ExchangeDays),
		fmt.Sprintf("Defect, wrong lens power or wrong item: tell us within %d days of delivery and we replace it, or refund it if we can't.", tracking.ProblemDays),
	}
	if d.shop.Website != "" {
		lines = append(lines, "Track your order at "+strings.TrimRight(d.shop.Website, "/")+"/track with your order number and phone number.")
	}
	d.font(9, muted)
	var wrapped []string
	for _, line := range lines {
		wrapped = append(wrapped, d.wrap(line, right-left)...)
	}
	d.ensure(float64(len(wrapped))*14 + 30)
	d.rule(d.y, hair, 0.6)
	d.y += 16
	d.label(left, d.y, "GOOD TO KNOW")
	d.y += 16
	d.font(9, muted)
	for _, line := range wrapped {
		d.at(left, d.y, line)
		d.y += 14
	}
}

// finish stamps the footer and page number on every page and returns the PDF bytes.
func (d *doc) finish() ([]byte, error) {
	pages := d.pdf.GetNumberOfPages()
	for page := 1; page <= pages && d.err == nil; page++ {
		d.err = d.pdf.SetPage(page)
		d.rule(pageH-56, hair, 0.6)
		d.font(8.5, muted)
		d.at(left, pageH-46, "Thank you for choosing Bongkey.")
		d.atRight(right, pageH-46, fmt.Sprintf("%s %s  ·  Page %d of %d", d.title, d.ref, page, pages))
	}
	if d.err != nil {
		return nil, fmt.Errorf("draw %s: %w", strings.ToLower(d.title), d.err)
	}
	return d.pdf.GetBytesPdfReturnErr()
}
