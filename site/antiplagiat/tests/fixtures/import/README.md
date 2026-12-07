Synthetic PDFs, generated with pypdf 6.21.4. No real documents or active content.

- locked.pdf: one blank page, password `fixture-password`.
- too-many.pdf: 201 blank pages, to verify rejection before reading pages.

Regenerate: use PdfWriter.add_blank_page(150, 200) for each page, call
PdfWriter.encrypt('fixture-password') for locked.pdf only, and write the result.
