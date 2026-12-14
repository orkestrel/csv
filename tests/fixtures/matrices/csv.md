# CSV

What RFC 4180 parsing, quoting, escaping, header resolution, ragged-row handling, strict mode, dialect switches, and formula sanitization do across every option combination.

## Reading

- A row is one rule. Its condition columns are checks on a subject, a blank cell is no check, and the row matches when every check is met.
- A check is `x`, `not x`, `a | b`, `none a | b`, `> 5`, `< 5`, `>= 5`, `<= 5`, `5..10`, or `outside 5..10`. Inside a table, write the bar as `\|`.
- Its outcome columns are what it concludes, one value a cell. Every row that matches speaks, and no two say different things of one subject.
- A state of `holds` is true of the library today and is verified against real `parseCSV`, `renderCSV`, `scanRecords`, `deriveHeader`, `buildRow`, `scanQuoted`, and `resolveParseOptions` calls.

## Axes

| column    | part      | from                                                                       |
| --------- | --------- | -------------------------------------------------------------------------- |
| area      | condition | `CSV_AREAS`: `tokenize`, `header`, `ragged`, `strict`, `dialect`, `render` |
| escape    | condition | `EscapeStyle`: `double`, `backslash`, or `na` when inapplicable            |
| quotes    | condition | `QuoteStyle`: `minimal`, `always`, `nonnumeric`, or `na` when inapplicable |
| ragged    | condition | `RaggedPolicy`: `collect`, `pad`, `error`, or `na` when inapplicable       |
| header    | condition | `ParseOptions.header`: `yes`, `no`, or `na` when inapplicable              |
| strict    | condition | `ParseOptions.strict`: `yes`, `no`, or `na` when inapplicable              |
| condition | condition | `CSV_CONDITIONS`: the input shape or option state under test               |
| flag      | condition | secondary boolean switch (`true`, `false`, or `na` when inapplicable)      |
| behavior  | outcome   | observed parser or renderer outcome for the subject                        |
| errorCode | outcome   | `CSVErrorCode` emitted (`clear` when no error occurs)                      |

## Tokenize and escaping

How the tokenizer resolves quotes and escapes under `double` and `backslash` escape styles.

| id    | area     | escape    | quotes | ragged | header | strict | condition         | flag | behavior     | errorCode          | why                                                                                 | state | today |
| ----- | -------- | --------- | ------ | ------ | ------ | ------ | ----------------- | ---- | ------------ | ------------------ | ----------------------------------------------------------------------------------- | ----- | ----- |
| csv-1 | tokenize | double    |        |        |        |        | doubledQuote      |      | unescaped    | clear              | Under the double escape style, a doubled quote decodes to one literal quote.        | holds |       |
| csv-2 | tokenize | backslash |        |        |        |        | doubledQuote      |      | badQuote     | BAD_QUOTE          | Under the backslash escape style, a doubled quote closes and leaves trailing data.  | holds |       |
| csv-3 | tokenize | backslash |        |        |        |        | backslashQuote    |      | unescaped    | clear              | Under the backslash escape style, backslash-quote and backslash-backslash unescape. | holds |       |
| csv-4 | tokenize | double    |        |        |        |        | backslashQuote    |      | badQuote     | BAD_QUOTE          | Under the double escape style, backslash-quote closes early and leaves a bad quote. | holds |       |
| csv-5 | tokenize |           |        |        |        |        | unterminatedQuote |      | unterminated | UNTERMINATED_QUOTE | An unclosed opening quote scans to end-of-input and emits UNTERMINATED_QUOTE.       | holds |       |
| csv-6 | tokenize |           |        |        |        |        | postCloseChar     |      | badQuote     | BAD_QUOTE          | Characters after a closing quote before the delimiter emit BAD_QUOTE.               | holds |       |
| csv-7 | tokenize |           |        |        |        |        | unquotedQuote     |      | badQuote     | BAD_QUOTE          | A quote inside an unquoted field emits BAD_QUOTE while keeping the character.       | holds |       |

## Headers and positional columns

How `deriveHeader` resolves column names when `header` is enabled or disabled.

| id     | area   | escape | quotes | ragged | header | strict | condition        | flag | behavior      | errorCode        | why                                                                                   | state | today |
| ------ | ------ | ------ | ------ | ------ | ------ | ------ | ---------------- | ---- | ------------- | ---------------- | ------------------------------------------------------------------------------------- | ----- | ----- |
| csv-8  | header |        |        |        | yes    |        | duplicateHeader  |      | disambiguated | DUPLICATE_HEADER | With header enabled, a repeated column name suffixes `_2` and emits DUPLICATE_HEADER. | holds |       |
| csv-9  | header |        |        |        | yes    |        | emptyHeader      |      | disambiguated | EMPTY_HEADER     | With header enabled, a blank column name gets positional `columnN` and EMPTY_HEADER.  | holds |       |
| csv-10 | header |        |        |        | no     |        | positionalHeader |      | positional    | clear            | With header disabled, columns become `column1..columnN` sized to the widest record.   | holds |       |

## Ragged rows

How `buildRow` pads, truncates, or drops rows whose field count differs from the header.

| id     | area   | escape | quotes | ragged  | header | strict | condition           | flag | behavior  | errorCode  | why                                                                     | state | today |
| ------ | ------ | ------ | ------ | ------- | ------ | ------ | ------------------- | ---- | --------- | ---------- | ----------------------------------------------------------------------- | ----- | ----- |
| csv-11 | ragged |        |        | collect |        |        | shortRow            |      | padded    | RAGGED_ROW | Under ragged collect, a short row pads missing columns with RAGGED_ROW. | holds |       |
| csv-12 | ragged |        |        | collect |        |        | longRow             |      | truncated | RAGGED_ROW | Under ragged collect, a long row truncates extras with RAGGED_ROW.      | holds |       |
| csv-13 | ragged |        |        | pad     |        |        | shortRow            |      | padded    | clear      | Under ragged pad, a short row pads silently without an error.           | holds |       |
| csv-14 | ragged |        |        | pad     |        |        | longRow             |      | truncated | clear      | Under ragged pad, a long row truncates silently without an error.       | holds |       |
| csv-15 | ragged |        |        | error   |        |        | shortRow \| longRow |      | dropped   | RAGGED_ROW | Under ragged error, any width mismatch drops the row with RAGGED_ROW.   | holds |       |
| csv-16 | ragged |        |        |         |        |        | exactRow            |      | kept      | clear      | An exact-width row keeps every field cleanly.                           | holds |       |

## Strict mode

Whether `parseCSV` throws the first discovered `CSVError` or collects errors into the result.

| id     | area   | escape | quotes | ragged | header | strict | condition         | flag | behavior  | errorCode          | why                                                                           | state | today |
| ------ | ------ | ------ | ------ | ------ | ------ | ------ | ----------------- | ---- | --------- | ------------------ | ----------------------------------------------------------------------------- | ----- | ----- |
| csv-17 | strict |        |        |        |        | yes    | shortRow          |      | thrown    | RAGGED_ROW         | When strict is true, a ragged row throws RAGGED_ROW immediately.              | holds |       |
| csv-18 | strict |        |        |        |        | yes    | unterminatedQuote |      | thrown    | UNTERMINATED_QUOTE | When strict is true, a tokenizer fault throws UNTERMINATED_QUOTE immediately. | holds |       |
| csv-19 | strict |        |        |        |        | yes    | duplicateHeader   |      | thrown    | DUPLICATE_HEADER   | When strict is true, a header fault throws DUPLICATE_HEADER immediately.      | holds |       |
| csv-20 | strict |        |        |        |        | no     | shortRow          |      | collected | RAGGED_ROW         | When strict is false, a ragged row collects RAGGED_ROW in `errors`.           | holds |       |
| csv-21 | strict |        |        |        |        | no     | unterminatedQuote |      | collected | UNTERMINATED_QUOTE | When strict is false, a tokenizer fault collects UNTERMINATED_QUOTE.          | holds |       |
| csv-22 | strict |        |        |        |        | no     | duplicateHeader   |      | collected | DUPLICATE_HEADER   | When strict is false, a header fault collects DUPLICATE_HEADER.               | holds |       |

## Dialect options

How blank lines, whitespace lines, comments, BOMs, trailing breaks, record limits, and invalid options behave.

| id     | area    | escape | quotes | ragged | header | strict | condition       | flag  | behavior | errorCode      | why                                                                           | state | today |
| ------ | ------- | ------ | ------ | ------ | ------ | ------ | --------------- | ----- | -------- | -------------- | ----------------------------------------------------------------------------- | ----- | ----- |
| csv-23 | dialect |        |        |        |        |        | blankLine       | true  | kept     | clear          | With blanks enabled, an empty line produces a single-field record.            | holds |       |
| csv-24 | dialect |        |        |        |        |        | blankLine       | false | omitted  | clear          | With blanks disabled, a wholly empty line is omitted from records.            | holds |       |
| csv-25 | dialect |        |        |        |        |        | whitespaceLine  | false | kept     | clear          | With blanks disabled, a whitespace-only line is not blank and stays a record. | holds |       |
| csv-26 | dialect |        |        |        |        |        | commentLine     |       | skipped  | clear          | A line opening with the configured comment prefix is skipped entirely.        | holds |       |
| csv-27 | dialect |        |        |        |        |        | leadingBom      |       | stripped | clear          | A single leading UTF-8 BOM is stripped before scanning positions.             | holds |       |
| csv-28 | dialect |        |        |        |        |        | trailingNewline |       | ignored  | clear          | A trailing record break at end-of-input produces no trailing empty record.    | holds |       |
| csv-29 | dialect |        |        |        |        |        | limitExceeded   |       | omitted  | LIMIT_EXCEEDED | Records past `limit` are omitted and emit LIMIT_EXCEEDED one time.            | holds |       |
| csv-30 | dialect |        |        |        |        |        | invalidOption   |       | rejected | INVALID_OPTION | Invalid separator, empty comment, or negative limit throws INVALID_OPTION.    | holds |       |

## Rendering, quoting, and sanitization

How `renderCSV` selects quoting policies and applies OWASP CSV formula-injection prefixes.

| id     | area   | escape | quotes                          | ragged | header | strict | condition                | flag  | behavior | errorCode | why                                                                               | state | today |
| ------ | ------ | ------ | ------------------------------- | ------ | ------ | ------ | ------------------------ | ----- | -------- | --------- | --------------------------------------------------------------------------------- | ----- | ----- |
| csv-31 | render |        | minimal \| always \| nonnumeric |        |        |        | delimiterInField         |       | quoted   | clear     | Every quote style wraps fields containing the delimiter, quote, CR, or LF.        | holds |       |
| csv-32 | render |        | minimal                         |        |        |        | plainText \| plainNumber |       | plain    | clear     | Under minimal quotes, plain text and plain numbers render unquoted.               | holds |       |
| csv-33 | render |        | always                          |        |        |        | plainText \| plainNumber |       | quoted   | clear     | Under always quotes, every field renders wrapped in quotes.                       | holds |       |
| csv-34 | render |        | nonnumeric                      |        |        |        | plainNumber              |       | plain    | clear     | Under nonnumeric quotes, a plain number renders unquoted.                         | holds |       |
| csv-35 | render |        | nonnumeric                      |        |        |        | plainText                |       | quoted   | clear     | Under nonnumeric quotes, non-numeric text renders wrapped in quotes.              | holds |       |
| csv-36 | render |        |                                 |        |        |        | formulaText              | true  | prefixed | clear     | With sanitize enabled, a formula-triggering prefix gains a leading single quote.  | holds |       |
| csv-37 | render |        |                                 |        |        |        | formulaText              | false | literal  | clear     | With sanitize disabled, a formula-triggering prefix renders unchanged.            | holds |       |
| csv-38 | render |        |                                 |        |        |        | signedNumber             | true  | literal  | clear     | With sanitize enabled, a signed numeric literal is exempt from formula prefixing. | holds |       |
