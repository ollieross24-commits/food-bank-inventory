# Food bank pantry

A stock list for a small food bank that runs on a phone. Scan or type food in, see what expires
first, and make a "most needed" list to share with donors.

It has no accounts, no tracking and no server. Your list stays in the browser on your device.

| Add | Stock | Most needed | Backup |
| --- | --- | --- | --- |
| ![Add food screen](docs/add.png) | ![Stock list screen](docs/stock.png) | ![Most needed screen](docs/most-needed.png) | ![Backup screen](docs/backup.png) |

All items in these pictures are made up.

## Using it on a phone

1. **Add.** Press *Scan barcode* and point the camera at the barcode. If the camera will not open,
   use *Use a photo of the barcode*, or type the number. A barcode is optional.
   Type the name, the quantity and, if there is one, the expiry date. Press *Add to stock*.
2. **Stock.** The food that expires first is at the top. Use *− 1*, *+ 1* or *Remove*.
   If you make a mistake, press *Undo* straight away.
   *All products and targets* lets you change how many to keep, or delete a product.
3. **Most needed.** Shows food that is below the number you want to keep. Expired food is not
   counted. Food that expires today still counts. Press *Download list (CSV)* or *Print*.
4. **Backup.** Press *Save backup file* often, and keep the file somewhere safe.
   *Restore from backup* replaces what is on the device, after you confirm.

To keep it like an app, use your browser's *Add to Home Screen*. After the first visit it also
works without the internet.

### How items are matched

- The same barcode means the same product. UPC and EAN forms of one barcode match each other.
- With no barcode, the same name (capital letters do not matter) means the same product.
- The same product with the same expiry date is added together.
- If a barcode is already saved under another name, nothing is saved and you are asked to use
  that name. If a name already has a different barcode, give the new one a different name
  (for example, add the size).
- Leaving "keep in stock" empty keeps the number you set before.

## Setup

There is no build step.

Run it on your own computer (needs [Node.js](https://nodejs.org) 22 or newer):

```sh
npm start
```

Then open <http://localhost:8080/>.

### Hosting on GitHub Pages

In the repository, go to *Settings > Pages*, choose *Deploy from a branch*, then `main` and
`/ (root)`. Open the `https://` address that GitHub shows you.

Phone cameras only work on secure (`https://`) pages. Opening your computer's plain `http://`
address over Wi-Fi from a phone will **not** open the camera.

## Privacy

- Stock data is stored in your browser only. Nothing is uploaded.
- Camera pictures and photos are read on the device and are not saved.
- The app loads files only from its own address. The web host can see ordinary visit logs.
- Backup and CSV files are plain, unencrypted files. Look after them.

## Tests

```sh
npm ci
npx playwright install chromium   # first time only
npm test                          # logic tests
npm run test:e2e                  # browser tests at phone size
npm run screenshots               # remakes docs/*.png
```

## Limitations

- One device only. There is no sync between phones or volunteers.
- Clearing the browser's data deletes the list. Save backups.
- Safari may delete data for sites that are not added to the Home Screen.
- Other web pages served from the same address (for example other GitHub Pages projects of the
  same account) could read the stored list.
- Not tested on physical phones. Tested only in Chromium's phone emulation, with drawn barcodes
  and a fake camera. Real packaging, glare and poor light may scan badly.
- Not tested in Safari, Firefox or with a screen reader. Printing on paper is not tested.
- This is not a food safety tool. Volunteers must check every package and its date.
- There is no product name lookup. The first time, you type the name.
- Only EAN-13, EAN-8, UPC-A and UPC-E barcodes are read.
- Products cannot be renamed, and a batch's date cannot be edited. Remove it and add it again.
- No encryption and no passwords. Anyone using the phone can see and change the list.
- Limits: 5,000 products, 20,000 batches, 2 MB of data, and quantities up to 99,999.

## License

[MIT](LICENSE). The barcode decoder in `vendor/zxing/` has its own licenses: see
[THIRD_PARTY.md](THIRD_PARTY.md).
