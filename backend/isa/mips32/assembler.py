"""The two-pass assembler: MIPS32 assembly text to machine words, the data segment and an address map."""
import logging
import re
import struct

from backend.isa import codec
from backend.isa.mips32._table import ENVIRONMENT, FORMATS, INSTRUCTIONS, OPERAND_TYPES, REAL
from backend.isa.mips32.preprocessor import MipsPreprocessor, in_macro
from backend.isa.mips32.dialect import (
    REGISTER_MAP, PSEUDO_INSTRUCTIONS, PSEUDO_HANDLERS, PSEUDO_SIZE_ESTIMATE, DIRECTIVES,
    DATA_SEGMENT_LIMIT, FP_REGISTER_MAP, NAME, is_name, is_register, unescaped, parse_int, split_operands, address_value,
)

# jalr reads both of its operands before giving up, so `jalr $foo, $bar` reports both bad names
_PARSE_EVERY_OPERAND = {"jalr"}

# Data directives that are automatically aligned to their natural size (MARS turns this off with .align 0)
AUTO_ALIGN_DIRECTIVES = {'.half': 2, '.word': 4, '.float': 4, '.double': 8}
# Bytes per value of the directives that take a list of values
STRING_DIRECTIVES = ('.asciiz', '.ascii')
DATA_VALUE_SIZE = {'.byte': 1, '.half': 2, '.word': 4, '.float': 4, '.double': 8}
_REPEAT_RE = re.compile(r'^(.*\S)\s*:\s*(0[xX][0-9a-fA-F]+|[0-9]+)$')


_LABEL_RE = re.compile(rf'\s*({NAME})\s*:\s*(.*)', re.DOTALL)


def _repeated(arg):
    """A data value written 'value:count', as in '.word 0:100', is (value, count); any other is (arg, 1)."""
    m = _REPEAT_RE.match(arg.strip())
    return (m.group(1), parse_int(m.group(2))) if m else (arg, 1)

logger = logging.getLogger(__name__)
# Basic configuration if running standalone for debugging
# logging.basicConfig(level=logging.DEBUG)


def _strip_comment(line):
    """Returns line without its '#' comment. A '#' inside a double-quoted string or a
    single-quoted character is text, and a backslash inside quotes escapes the next character."""
    quote = None
    escaped = False
    for i, ch in enumerate(line):
        if quote:
            if escaped:
                escaped = False
            elif ch == '\\':
                escaped = True
            elif ch == quote:
                quote = None
        elif ch in ('"', "'"):
            quote = ch
        elif ch == '#':
            return line[:i]
    return line

class MipsAssembler:
    def __init__(self):
        self.symbol_table = {}
        self.data_segment = bytearray() # Store data segment contents
        self.current_address = 0
        self.base_text_address = ENVIRONMENT["start"]["text"]
        self.base_data_address = ENVIRONMENT["start"]["data"]
        self.parsed_lines = [] # Store detailed parsed info from first pass
        self.machine_code = [] # Stores generated integer machine code words
        self.errors = []
        self.in_data_segment = False
        # Address counter of each section; the current section's counter lives in current_address
        self.section_address = {"text": self.base_text_address, "data": self.base_data_address}
        self.address_to_line_map = {} # Map address -> original source line number
        self.address_to_file_map = {} # and -> its file's name, for a program made of files
        self._file = None             # the file of the line being assembled, if it has a name
        self._place = ""              # and where in a macro it comes from, for messages

    def _start_pass(self):
        """Every pass starts in .text with both section counters at their base addresses."""
        self.section_address = {"text": self.base_text_address, "data": self.base_data_address}
        self.current_address = self.base_text_address
        self.in_data_segment = False
        self.auto_align = True
        self.last_data = None         # the data directive that a line of values goes on with
        self._file, self._place = None, ""

    def _move_section(self, directive, args, line_num, original_text):
        """Continues the section at the address after .data or .text. The simulator loads the program's
        text in one piece, so .text can only name the address it has reached."""
        try:
            address, = map(parse_int, args)
        except ValueError:
            self._add_error(line_num, f"{directive} takes nothing or one address, not '{', '.join(args)}'", original_text)
            return
        if directive == ".text":
            if address != self.current_address:
                self._add_error(line_num, f".text cannot continue at 0x{address & 0xFFFFFFFF:08x}: instructions are kept "
                                          f"in one piece, and the next one is at 0x{self.current_address:08x}", original_text)
        elif self.base_data_address <= address < DATA_SEGMENT_LIMIT:
            self.current_address = address
        else:
            self._add_error(line_num, f".data cannot continue at 0x{address & 0xFFFFFFFF:08x}: static data lies between "
                                      f"0x{self.base_data_address:08x} and 0x{DATA_SEGMENT_LIMIT - 1:08x}", original_text)

    def _enter_line(self, line):
        """Goes on to a line, as the preprocessor or _parse_line gives it. Every file starts in .text, as in MARS."""
        if line['filename'] != self._file:
            self.last_data = None
            self._enter_section(data=False)
        self._point_at(line)

    def _point_at(self, line):
        """The errors that follow are about this line."""
        self._file, self._place = line['filename'], in_macro(line)

    def _entry_point(self):
        """Where execution starts: main, when the program declares it .globl and it labels an
        instruction (MARS's "start at main"); None means the first instruction."""
        address = self.symbol_table.get("main")
        if "main" not in self.global_symbols or address is None:
            return None
        if not self.base_text_address <= address < self.base_text_address + 4 * len(self.machine_code):
            return None
        return address

    def _align_data(self, boundary):
        """Advances the data address to a multiple of boundary. Labels at the unaligned address
        move with it, so a label on (or just before) an aligned directive names the data rather
        than the padding, as in MARS."""
        misalign = self.current_address % boundary
        if not misalign:
            return
        aligned = self.current_address + boundary - misalign
        for label, address in self.symbol_table.items():
            if address == self.current_address:
                self.symbol_table[label] = aligned
        self.current_address = aligned

    def _enter_section(self, data):
        """Makes .data (data=True) or .text the current section. Each section keeps its own
        address counter, so returning to a section continues where it left off, as in MARS."""
        if data == self.in_data_segment:
            return
        leaving, entering = ("data", "text") if self.in_data_segment else ("text", "data")
        self.section_address[leaving] = self.current_address
        self.current_address = self.section_address[entering]
        self.in_data_segment = data

    def _add_error(self, line_num, message, instruction_text=""):
        """Adds an error in the current file, preventing duplicates for the same line/message."""
        message += self._place
        if not any(err['line'] == line_num and err['message'] == message for err in self._errors_here()):
             logger.debug(f"Adding error: Line {line_num}, Msg: {message}, Text: '{instruction_text}'")
             error = {"line": line_num, "message": message, "text": instruction_text}
             if self._file is not None:
                 error["file"] = self._file
             self.errors.append(error)

    def _errors_here(self):
        """The errors in the current file."""
        return [error for error in self.errors if error.get("file") == self._file]

    def _parse_register(self, reg_str, line_num, instruction_text):
        """Converts register name ($t0, $3, etc.) to its number."""
        if not reg_str:
             self._add_error(line_num, "Empty register operand.", instruction_text)
             return None
        reg_str_lower = reg_str.lower()
        if reg_str_lower not in REGISTER_MAP:
            self._add_error(line_num, f"Invalid register name: '{reg_str}'", instruction_text)
            return None
        return REGISTER_MAP[reg_str_lower]

    def _parse_immediate(self, imm_str, line_num, instruction_text, bits=16, signed=True):
        """Converts immediate string (dec/hex) to int, checks range."""
        if not imm_str:
             self._add_error(line_num, "Empty immediate value.", instruction_text)
             return None
        try:
            val = parse_int(imm_str)
        except ValueError:
            self._add_error(line_num, f"Invalid immediate value: '{imm_str}'", instruction_text)
            return None

        # Range checking
        if signed:
            min_val, max_val = -(1 << (bits - 1)), (1 << (bits - 1)) - 1
            if not (min_val <= val <= max_val):
                self._add_error(line_num, f"Immediate '{imm_str}' out of range for {bits}-bit signed value ({min_val} to {max_val})", instruction_text)
                return None
            # Return the value masked to 'bits' width for encoding (handles 2's complement)
            return val & ((1 << bits) - 1)
        else: # Unsigned
            min_val, max_val = 0, (1 << bits) - 1
            if not (min_val <= val <= max_val):
                 self._add_error(line_num, f"Immediate '{imm_str}' out of range for {bits}-bit unsigned value ({min_val} to {max_val})", instruction_text)
                 return None
            return val # Already positive and within range

    def _encode_data_value(self, directive, val_str, line_num, original_text):
        """The little-endian bytes of one .byte/.half/.word/.float/.double value, or None after
        adding an error. A .word may name a label, whose address it stores. .byte and .half take
        a signed or an unsigned value of their width, as MARS stores both."""
        size = DATA_VALUE_SIZE[directive]
        if directive in (".float", ".double"):
            try:
                if "_" in val_str:      # allowed by Python, but not by MARS
                    raise ValueError
                number = re.sub(r"(?<=[\d.])[fFdD]$", "", val_str)     # 1.5f and 1.5d, as in Java
                return struct.pack('<f' if directive == ".float" else '<d', float(number))
            except ValueError:
                self._add_error(line_num, f"Invalid value for {directive}: '{val_str}'", original_text)
            except OverflowError:
                self._add_error(line_num, f"Value '{val_str}' out of range for {directive}", original_text)
            return None
        try:
            val = parse_int(val_str)
        except ValueError:
            if directive != ".word":
                self._add_error(line_num, f"Invalid value for {directive}: '{val_str}'", original_text)
                return None
            found = address_value(val_str.strip(), self.symbol_table)
            if isinstance(found, str):
                self._add_error(line_num, found if found.startswith("Undefined label")
                                else f"Invalid value for .word: '{val_str}'", original_text)
                return None
            val = found[0]
        bits = 8 * size
        if not -(1 << (bits - 1)) <= val < (1 << bits):
            self._add_error(line_num, f"Value '{val_str}' out of range for {directive}", original_text)
            return None
        return (val & ((1 << bits) - 1)).to_bytes(size, byteorder='little')

    def _parse_string_list(self, args_str, directive, line_num, original_line):
        """Operands of .ascii/.asciiz: one or more double-quoted strings separated by commas
        (MARS also accepts spaces). Returns the unescaped strings; on a malformed operand, adds
        an error and returns the strings read before it."""
        strings = []
        pos, n = 0, len(args_str)
        while pos < n:
            ch = args_str[pos]
            if ch.isspace() or ch == ',':
                pos += 1
                continue
            if ch != '"':
                token = re.match(r'[^\s,]+', args_str[pos:]).group(0)
                self._add_error(line_num, f"{directive} expects double-quoted strings separated by commas, got {token}", original_line)
                return strings
            end = pos + 1
            while end < n and args_str[end] != '"':
                end += 2 if args_str[end] == '\\' else 1 # \" does not end the string
            if end >= n:
                self._add_error(line_num, f"Unterminated string for {directive}: {args_str[pos:]}", original_line)
                return strings
            raw_string = args_str[pos + 1:end]
            strings.append(unescaped(raw_string))
            pos = end + 1
        if not strings:
            self._add_error(line_num, f"{directive} expects at least one double-quoted string", original_line)
        return strings

    def _directive_args(self, directive, text, line_num, original_line):
        if directive in STRING_DIRECTIVES:      # without a string on this line, one may follow on the next
            return self._parse_string_list(text, directive, line_num, original_line) if text else []
        if directive == '.globl':
            return text.replace(',', ' ').split()
        return split_operands(text)

    def _is_data(self, word, rest):
        """Whether a line in .data holds values. MARS takes any line that starts with no instruction and no
        directive for that; names count only as values of a .word here, so that a misspelt instruction is
        reported as one."""
        if re.match(r"[\"'+-]|\.?\d", word):
            return True
        return (self.last_data == ".word" and is_name(word) and word.lower() not in REAL and word.lower() not in PSEUDO_INSTRUCTIONS
                and not any(is_register(op) or '(' in op for op in split_operands(rest)))

    def _parse_line(self, line, line_num):
        """ Parses a raw line into its components (label, directive, instruction, operands). """
        original_line = line
        line = _strip_comment(line).strip()
        if not line:
            return None # Skip empty/comment lines

        # --- Check for Label ---
        label_match = _LABEL_RE.match(line)
        label = None
        if label_match and is_name(label_match.group(1)):
            label = label_match.group(1)
            line = label_match.group(2).strip()

        if not line: # Line could just be a label
            return {"type": "label_only", "label": label, "line_num": line_num, "original_text": original_line}

        # The first word ends at a space, a comma or a string; commas around it count as spaces, as in MARS
        word, rest = re.match(r'[\s,]*([^\s,"]*)[\s,]*(.*)', line, re.DOTALL).groups()
        if not word:
            if not rest:                                    # nothing but commas
                return {"type": "label_only", "label": label, "line_num": line_num, "original_text": original_line} if label else None
            word, rest = rest, ""                           # a string, which no line starts with

        # --- Check for Directive ---
        if word.startswith('.') and not word[1:2].isdigit():
            directive = word.lower()
            args = self._directive_args(directive, rest, line_num, original_line)
            if directive in DATA_VALUE_SIZE or directive in STRING_DIRECTIVES:
                self.last_data = directive
            elif directive == ".space":
                self.last_data = None

            # Validate directive name
            if directive not in DIRECTIVES:
                 self._add_error(line_num, f"Unknown directive: '{directive}'", original_line)
                 # Still return a structure so parsing continues, but mark as invalid?
                 # Or return None here to fully ignore? Let's return structure.

            return {"type": "directive", "label": label, "directive": directive, "args": args, "line_num": line_num, "original_text": original_line}

        # --- Values that go on with the last data directive ---
        if self.in_data_segment and self._is_data(word, rest):
            if self.last_data:
                return {"type": "directive", "label": label, "directive": self.last_data, "goes_on": True,
                        "args": self._directive_args(self.last_data, line, line_num, original_line),
                        "line_num": line_num, "original_text": original_line}
            self._add_error(line_num, "These values need a directive before them, such as .word", original_line)
            return {"type": "label_only", "label": label, "line_num": line_num, "original_text": original_line}

        # --- Assume Instruction ---
        instruction = word.lower()
        operands = split_operands(rest)

        return {
            "type": "instruction",
            "label": label,
            "instruction": instruction,
            "operands": operands,
            "line_num": line_num,
            "original_text": original_line
        }

    def _pseudo_size(self, parsed, known_symbols):
        """Exact size in bytes of a pseudo-instruction, using the best symbol table available."""
        handler_key = PSEUDO_INSTRUCTIONS[parsed["instruction"]]
        handler_func = PSEUDO_HANDLERS.get(handler_key)
        symbols = known_symbols if known_symbols is not None else self.symbol_table
        expanded = None
        if handler_func:
            try:
                expanded = handler_func(dict(parsed), symbols, self.current_address)
            except Exception:
                expanded = None
        if isinstance(expanded, list) and expanded:
            return 4 * len(expanded)
        return 4 * PSEUDO_SIZE_ESTIMATE.get(handler_key, 1)

    def first_pass(self, lines_data, known_symbols=None):
        """ Pass 1: Build symbol table, parse lines, handle basic directives for address calculation.
        known_symbols: symbol table from a previous iteration, used to size pseudo-instructions exactly. """
        self.symbol_table = {}
        self.global_symbols = set()
        self.parsed_lines = []
        self.errors = []
        self._start_pass()

        declared = []       # the .globl lines and their names

        logger.debug("--- Starting First Pass ---")
        for line_obj in lines_data:
            self._enter_line(line_obj)
            line_num = line_obj['line_num']
            line = line_obj['text']
            parsed = self._parse_line(line, line_num)
            if not parsed: continue
            
            parsed['filename'], parsed['macro'] = line_obj['filename'], line_obj.get('macro')

            # .half/.word/.float/.double are aligned to their natural size; labels move with them
            if (parsed["type"] == "directive" and self.in_data_segment and self.auto_align
                    and parsed["directive"] in AUTO_ALIGN_DIRECTIVES):
                self._align_data(AUTO_ALIGN_DIRECTIVES[parsed["directive"]])

            # Assign current address *before* potentially modifying it for the current item
            parsed["address"] = self.current_address
            original_text = parsed["original_text"] # Cache for logging/errors

            if parsed.get("label"):
                label = parsed["label"]
                if label in self.symbol_table:
                    self._add_error(line_num, f"Duplicate label definition: {label}", original_text)
                else:
                    # Ensure label doesn't conflict with instruction names etc. (optional check)
                    self.symbol_table[label] = self.current_address
                    logger.debug(f"Pass 1: Label '{label}' defined at address 0x{self.current_address:08x}")

            # Handle section switching first
            if parsed["type"] == "directive" and parsed["directive"] in (".data", ".text"):
                self._enter_section(parsed["directive"] == ".data")
                if parsed["directive"] == ".data":
                    self.auto_align = True # Every .data undoes an earlier .align 0, as in MARS
                if parsed["args"]:
                    self._move_section(parsed["directive"], parsed["args"], line_num, original_text)
                logger.debug(f"Pass 1: In {parsed['directive']} at 0x{self.current_address:08x}")
                # Store the parsed line even if it's just the directive
                self.parsed_lines.append(parsed)
                continue # Directive itself takes no space

            # Handle directives that allocate space/data OR declare symbols
            if parsed["type"] == "directive":
                 directive = parsed["directive"]
                 args = parsed["args"]
                 increment = 0

                 # --- Handle Symbol Declaration Directives ---
                 if directive in [".globl", ".extern"]:
                     if not args:
                         self._add_error(line_num, f"Directive '{directive}' requires at least one symbol argument", original_text)
                     elif directive == ".globl":
                         self.global_symbols.update(args)
                         declared.append((line_obj, args))
                     # These directives do not take space or change the current address
                     self.parsed_lines.append(parsed) # Store parsed line
                     continue # Move to next line

                 if directive not in DIRECTIVES:
                     continue # _parse_line has added the error

                 # --- Handle Data Allocation/Alignment Directives ---
                 if not self.in_data_segment:
                      # Only allow these directives in .data segment
                      self._add_error(line_num, f"Directive '{directive}' only allowed in .data segment", original_text)
                      self.parsed_lines.append(parsed) # Store parsed line anyway
                      continue

                 elif directive in DATA_VALUE_SIZE:
                     increment = DATA_VALUE_SIZE[directive] * sum(_repeated(a)[1] for a in args)
                 elif directive == ".space":
                     if len(args) == 1:
                         try:
                             size = parse_int(args[0])
                             if size < 0: raise ValueError
                             increment = size
                         except ValueError: self._add_error(line_num, f"Invalid size for .space: {args[0]}", original_text)
                     else: self._add_error(line_num, ".space expects one argument (size in bytes)", original_text)
                 elif directive in (".asciiz", ".ascii"):
                     # .asciiz ends each string in the list with its own NUL, as in MARS;
                     # malformed operands were reported by _parse_string_list
                     terminator = 1 if directive == ".asciiz" else 0
                     increment = sum(len(s) + terminator for s in args)
                 elif directive == ".align":
                     if len(args) == 1:
                         try:
                             n = parse_int(args[0])
                             if not 0 <= n <= 31: raise ValueError
                             if n == 0:
                                 # .align 0 turns off automatic alignment until the next .data, as in MARS
                                 self.auto_align = False
                             elif -(-self.current_address >> n << n) <= DATA_SEGMENT_LIMIT:
                                 self._align_data(1 << n)
                             else:
                                 increment = 1 << n      # too far, which is reported below
                         except ValueError: self._add_error(line_num, f"Invalid alignment value for .align: {args[0]} (must be 0-31)", original_text)
                     else: self._add_error(line_num, ".align expects one argument (power of 2 exponent)", original_text)
                 # Add other directives (.float, .double) if needed

                 if self.current_address + increment > DATA_SEGMENT_LIMIT:
                     self._add_error(line_num, f"This {directive} goes past the end of the data segment (0x{DATA_SEGMENT_LIMIT - 1:08x})", original_text)
                     continue # Not kept, so that the second pass does not build it
                 self.current_address += increment
                 logger.debug(f"Pass 1: Directive '{directive}' at 0x{parsed['address']:08x}, incremented address by {increment} to 0x{self.current_address:08x}")


            # Handle instructions (only estimate size for now, expansion happens later)
            elif parsed["type"] == "instruction":
                 if self.in_data_segment:
                     self._add_error(line_num, "Instructions not allowed in .data segment", original_text)
                 else:
                     # Estimate size - assume 4 bytes unless known pseudo-op expands
                     instr_name = parsed["instruction"]
                     estimated_increment = 4
                     if instr_name in PSEUDO_INSTRUCTIONS:
                         # Size the expansion exactly (li/la can be 1 or 2 instructions)
                         estimated_increment = self._pseudo_size(parsed, known_symbols)
                     self.current_address += estimated_increment
                     logger.debug(f"Pass 1: Instruction '{instr_name}' at 0x{parsed['address']:08x}, estimated increment {estimated_increment}, next addr 0x{self.current_address:08x}")


            # Store the parsed line info after processing (ensure this is done for all valid parsed types)
            self.parsed_lines.append(parsed)
        self._check_strings_follow()
        for line_obj, names in declared:
            self._point_at(line_obj)
            for name in names:
                if name not in self.symbol_table:
                    self._add_error(line_obj['line_num'], f"No label is called '{name}', so it cannot be declared with .globl", line_obj['text'])
        logger.debug("--- First Pass Complete ---")


    def _check_strings_follow(self):
        """Reports each .ascii or .asciiz that has no string, neither on its line nor on the next one."""
        waiting = None
        for parsed in self.parsed_lines + [{"type": "end"}]:
            if parsed["type"] == "label_only":
                continue
            if waiting and not parsed.get("goes_on"):
                self._point_at(waiting)
                self._add_error(waiting["line_num"], f"{waiting['directive']} expects at least one double-quoted string", waiting["original_text"])
            empty = parsed.get("directive") in STRING_DIRECTIVES and not parsed["args"] and not parsed.get("goes_on")
            waiting = parsed if empty and not any(e["line"] == parsed["line_num"] and e.get("file") == parsed["filename"] for e in self.errors) else None

    def second_pass(self):
        """ Pass 2: Expand pseudo instructions, resolve labels, generate machine code and data segment. """
        final_instructions = [] # List to hold only *base* instructions after expansion
        self.machine_code = [] # Reset machine code list (stores integers)
        self.data_segment = bytearray() # Reset data segment
        self._start_pass()
        self.address_to_line_map = {} # Reset maps for this assembly run
        self.address_to_file_map = {}

        logger.debug("--- Starting Second Pass ---")

        # --- Pass 2a: Expand Pseudo Instructions, Calculate Final Addresses, Build Data Segment ---
        logger.debug("--- Pass 2a: Expanding Pseudo-instructions, Calculating Addresses, Building Data ---")
        for parsed_line in self.parsed_lines:
            self._enter_line(parsed_line)
            line_num = parsed_line["line_num"]
            original_text = parsed_line["original_text"]

            # Handle section switching
            if parsed_line["type"] == "directive" and parsed_line["directive"] in (".data", ".text"):
                self._enter_section(parsed_line["directive"] == ".data")
                logger.debug(f"Pass 2a: In {parsed_line['directive']} at 0x{self.current_address:08x}")
                continue # Directive itself takes no space

            # Process instructions (expand if pseudo) in .text segment
            if parsed_line["type"] == "instruction" and not self.in_data_segment:
                instruction_name = parsed_line["instruction"]
                expanded_base_instructions = []

                # Check if it's a pseudo-instruction first
                if instruction_name in PSEUDO_INSTRUCTIONS:
                    handler_key = PSEUDO_INSTRUCTIONS[instruction_name]
                    handler_func = PSEUDO_HANDLERS.get(handler_key)

                    if handler_func:
                        try:
                            parsed_line_with_context = {**parsed_line, "original_text": original_text, "line_num": line_num}
                            expanded = handler_func(parsed_line_with_context, self.symbol_table, self.current_address)

                            if expanded is None:
                                logger.warning(f"Pass 2a: Expansion failed for '{instruction_name}' on line {line_num}")
                                self._add_error(line_num, f"Invalid operands for pseudo-instruction '{instruction_name}'", original_text)
                                expanded_base_instructions = []
                            elif isinstance(expanded, str):      # the expansion's own error message
                                self._add_error(line_num, expanded, original_text)
                                expanded_base_instructions = []
                            else:
                                expanded_base_instructions = expanded if isinstance(expanded, list) else [expanded]
                        except Exception as e:
                            logger.error(f"Exception during expansion of '{instruction_name}' on line {line_num}: {e}", exc_info=True)
                            self._add_error(line_num, f"Internal error expanding pseudo-instruction '{instruction_name}': {e}", original_text)
                            expanded_base_instructions = []
                    else:
                        self._add_error(line_num, f"Internal Error: No handler found for pseudo-instruction key '{handler_key}'", original_text)
                        expanded_base_instructions = []

                # Check if it's a known base instruction or syscall
                elif self._is_base_instruction(instruction_name):
                    expanded_base_instructions = [parsed_line]
                # Check unknown instructions (error added in Pass 1 or here if missed)
                else:
                    if not any(e['line'] == line_num and e['message'].startswith("Unknown instruction") for e in self._errors_here()):
                         self._add_error(line_num, f"Unknown instruction: '{instruction_name}'", original_text)
                    expanded_base_instructions = []

                # Add expanded instructions to final list and assign addresses
                for i, base_instr in enumerate(expanded_base_instructions):
                    if not base_instr or self.errors: continue

                    base_instr['type'] = 'instruction' # Ensure type is correct
                    base_instr['address'] = self.current_address
                    base_instr['original_line_num'] = line_num # Keep track for errors
                    base_instr['original_text'] = original_text # Keep track for errors
                    base_instr['filename'], base_instr['macro'] = self._file, parsed_line['macro']
                    if i > 0: base_instr['label'] = None # Label only applies to first expanded instruction

                    base_instr_addr = self.current_address # Address of this base instruction
                    final_instructions.append(base_instr)
                    self.address_to_line_map[base_instr_addr] = line_num # Map address to ORIGINAL source line
                    if self._file is not None:
                        self.address_to_file_map[base_instr_addr] = self._file
                    self.current_address += 4 # Each base instruction is 4 bytes
                    logger.debug(f"Pass 2a: Added base instruction '{base_instr['instruction']}' at 0x{base_instr['address']:08x}, next addr 0x{self.current_address:08x} (from line {line_num})")

            # Process data directives (fill data_segment) in .data segment
            elif parsed_line["type"] == "directive" and self.in_data_segment:
                 directive = parsed_line["directive"]
                 args = parsed_line["args"]
                 data = bytearray()
                 if directive in DATA_VALUE_SIZE:
                     if parsed_line.get("goes_on") and is_name(args[0]) and args[0] not in self.symbol_table:
                         self._add_error(line_num, f"'{args[0]}' is no instruction, and no label whose address could be stored here", original_text)
                         continue
                     for val_str, count in map(_repeated, args):
                         encoded = self._encode_data_value(directive, val_str, line_num, original_text)
                         if encoded is not None:
                             data.extend(encoded * count)

                 elif directive in (".asciiz", ".ascii"):
                     for text in args:
                         wide = next((ch for ch in text if ord(ch) > 0xFF), None)
                         if wide:
                             self._add_error(line_num, f"'{wide}' does not fit in a byte: strings hold ASCII and letters such as é, up to U+00FF", original_text)
                             continue
                         data.extend(text.encode('latin-1'))
                         if directive == ".asciiz":
                             data.append(0) # Each string gets its own terminator

                 # Gaps left by .space, .align and .data's address are filled with zeros
                 offset = parsed_line["address"] - self.base_data_address
                 self.data_segment.extend(bytes(max(0, offset - len(self.data_segment))))
                 self.data_segment[offset:offset + len(data)] = data


        if self.errors:
            logger.warning("Errors detected after Pass 2a (Expansion/Addressing/Data Gen). Stopping assembly.")
            return # Stop if errors occurred

        # --- Pass 2b: Assemble Base Instructions ---
        logger.debug("--- Pass 2b: Assembling Base Instructions ---")
        self.machine_code = [] # Ensure it's clear before starting
        for instr_details in final_instructions:
            if self.errors: break # Stop if errors detected

            self._point_at(instr_details)
            line_num = instr_details["original_line_num"]
            original_text = instr_details["original_text"]
            instr = instr_details["instruction"]
            operands = instr_details["operands"]
            address = instr_details["address"]

            machine_word = None
            if instr not in REAL:
                 self._add_error(line_num, f"Internal Error: Unknown instruction '{instr}' reached Pass 2b.", original_text)
                 continue

            try:
                machine_word = self._encode(instr_details)
                if machine_word is None:
                     logger.warning(f"Encoding failed for instruction on line {line_num}: '{original_text}'")
                     # Error should have been added by the encode function
                     # Append placeholder only if we want partial output despite errors
                     # self.machine_code.append(0x00000000)
                     # For now, let's stop adding code if an error occurs in encoding
                     break # Stop processing further instructions on encoding error
                else:
                     self.machine_code.append(machine_word) # Add integer code
                     logger.debug(f"Pass 2b: Assembled 0x{machine_word:08x} for '{instr} {' '.join(operands)}' at 0x{address:08x} (from line {line_num})")
            except Exception as e:
                logger.error(f"Exception during encoding of '{instr}' on line {line_num}: {e}", exc_info=True)
                self._add_error(line_num, f"Internal error encoding instruction '{instr}': {e}", original_text)
                # self.machine_code.append(0x00000000) # Placeholder on exception
                break # Stop processing further instructions on exception


    @staticmethod
    def _is_base_instruction(name):
        return name in REAL

    def _parse_fp_register(self, reg_str, line_num, instruction_text, must_be_even=False):
        """Converts an FP register name ($f0..$f31) to its number."""
        if not reg_str:
            self._add_error(line_num, "Empty FP register operand.", instruction_text)
            return None
        reg = FP_REGISTER_MAP.get(reg_str.lower())
        if reg is None:
            self._add_error(line_num, f"Invalid FP register name: '{reg_str}' (expected $f0-$f31)", instruction_text)
            return None
        if must_be_even and reg % 2 != 0:
            self._add_error(line_num, f"Double-precision operand '{reg_str}' must be an even-numbered FP register", instruction_text)
            return None
        return reg

    def _parse_cop0_register(self, reg_str, line_num, instruction_text):
        """CP0 register operand: '$12', '12' or any GPR-style name (e.g. $t4 == 12)."""
        if reg_str and reg_str.lower() in REGISTER_MAP:
            return REGISTER_MAP[reg_str.lower()]
        try:
            val = parse_int(reg_str)
            if 0 <= val < 32:
                return val
        except (TypeError, ValueError):
            pass
        self._add_error(line_num, f"Invalid CP0 register: '{reg_str}'", instruction_text)
        return None

    def _branch_offset(self, label, address, bits, line_num, original_text):
        """The word offset from address + 4 to label, as a bits-wide field value, or None on error."""
        target_addr = self._resolve_label(label, address, line_num, original_text)
        if target_addr is None:
            return None
        pc_plus_4 = address + 4
        byte_offset = target_addr - pc_plus_4
        if byte_offset % 4 != 0:
            self._add_error(line_num, f"Branch target address 0x{target_addr:08x} for label '{label}' is not word-aligned "
                                      f"relative to PC+4 (0x{pc_plus_4:08x})", original_text)
            return None
        word_offset = byte_offset >> 2
        if not (-(1 << (bits - 1)) <= word_offset <= (1 << (bits - 1)) - 1):
            self._add_error(line_num, f"Branch target '{label}' (offset {word_offset}) too far for {bits}-bit signed relative offset.", original_text)
            return None
        return word_offset & ((1 << bits) - 1)

    def _jump_target(self, target_str, address, line_num, original_text):
        """The field value of a j/jal target (a label or an address), or None on error."""
        if target_str in self.symbol_table:
            target_addr = self.symbol_table[target_str]
        else:
            try:
                target_addr = parse_int(target_str)
            except ValueError:
                self._add_error(line_num, f"Invalid jump target: '{target_str}' is not a defined label or a valid address.", original_text)
                return None
        if not -(1 << 31) <= target_addr <= 0xFFFFFFFF:
            self._add_error(line_num, f"Jump target address '{target_str}' does not fit in 32 bits.", original_text)
            return None
        if target_addr % 4 != 0:
            self._add_error(line_num, f"Jump target address 0x{target_addr:08x} is not word-aligned.", original_text)
            return None
        target_addr &= 0xFFFFFFFF
        pc_plus_4 = (address + 4) & 0xFFFFFFFF
        if (pc_plus_4 & 0xF0000000) != (target_addr & 0xF0000000):
            self._add_error(line_num, f"Jump target address 0x{target_addr:08x} is outside the 256MB region of "
                                      f"PC+4 (0x{pc_plus_4:08x}).", original_text)
            return None
        return (target_addr >> 2) & 0x03FFFFFF

    def _parse_operand(self, type_name, text, instr, address, line_num, original_text):
        """The field value of one operand of the given operand type, or None after adding an error."""
        spec = OPERAND_TYPES[type_name]
        kind = spec["kind"]
        if kind == "register":
            if spec["file"] == "fpr":
                return self._parse_fp_register(text, line_num, original_text, must_be_even=spec.get("even", False))
            if spec["file"] == "cp0":
                return self._parse_cop0_register(text, line_num, original_text)
            return self._parse_register(text, line_num, original_text)
        if kind == "immediate":
            bits, signed = spec["bits"], spec["signed"]
            if signed == "either":
                # Signed, except that the raw bit pattern of a negative value is accepted too
                try:
                    signed = not ((1 << (bits - 1)) <= parse_int(text) < (1 << bits))
                except ValueError:
                    signed = True
            return self._parse_immediate(text, line_num, original_text, bits=bits, signed=signed)
        if kind == "pcrel":
            return self._branch_offset(text, address, spec["bits"], line_num, original_text)
        if kind == "pseudodirect":
            return self._jump_target(text, address, line_num, original_text)
        raise ValueError(f"operand type '{type_name}' cannot be assembled")

    def _check_operand_count(self, instr, operands, expected, line_num, original_text):
        if len(operands) != expected:
            self._add_error(line_num, f"Incorrect operand count for '{instr}'. Expected {expected}, got {len(operands)}.", original_text)
            return False
        return True

    def _encode(self, instr_details):
        """Encodes one base instruction from its entry in the instruction table: the integer
        machine word, or None after adding an error."""
        instr = instr_details["instruction"]
        operands = instr_details["operands"]
        line_num = instr_details["original_line_num"]
        original_text = instr_details["original_text"]
        address = instr_details["address"]
        entry = INSTRUCTIONS[REAL[instr]]

        if entry["word"] is not None:                       # eret: one fixed word
            if not self._check_operand_count(instr, operands, 0, line_num, original_text):
                return None
            return entry["word"]

        specs = entry["operands"]
        leading = entry["leading"]
        if leading and len(operands) == len(specs) + 1:     # bc1t 0, label  /  c.eq.s 0, $f0, $f2
            if operands[0].strip() not in OPERAND_TYPES[leading]["accepts"]:
                self._add_error(line_num, f"Only FP condition code 0 is supported for '{instr}'", original_text)
                return None
            operands = operands[1:]

        values = {}
        defaults = entry["defaults"]
        if defaults and len(operands) == len(specs) - len(defaults):    # jalr rs  ->  jalr $ra, rs
            values = {field: defaults[name] for name, _, field in specs if name in defaults}
            specs = specs[len(defaults):]
        elif len(operands) != len(specs):
            if defaults:
                self._add_error(line_num, f"Incorrect operand count for '{instr}'. Expected {len(specs) - len(defaults)} or {len(specs)}, got {len(operands)}.", original_text)
                return None
            # An integer load or store reaches this point already split into rt, offset, base
            if not (entry["memory"] and entry["format"] == "I" and operands):
                self._check_operand_count(instr, operands, len(specs), line_num, original_text)
                return None

        failed = False
        for i, (_, type_name, field) in enumerate(specs):
            value = self._parse_operand(type_name, operands[i], instr, address, line_num, original_text)
            if value is None:
                failed = True
                if instr not in _PARSE_EVERY_OPERAND:
                    break
            else:
                values[field] = value
        if failed:
            return None

        fields = FORMATS[entry["format"]]["fields"]
        word = entry["base"]
        for field, value in values.items():
            word = codec.insert(word, fields[field], value)
        return word

    def _resolve_label(self, label_name, current_pc, line_num, instruction_text):
        """Looks up label address, returns address integer or None on error.
        '@0x...' is an absolute address, used by expansions that branch within themselves."""
        if label_name.startswith('@'):
            return int(label_name[1:], 16)
        if label_name not in self.symbol_table:
            self._add_error(line_num, f"Undefined label: '{label_name}'", instruction_text)
            return None
        return self.symbol_table[label_name]

    def assemble(self, payload):
        """ Main method to assemble MIPS code. Payload can be a string, or a list of files as dicts with
        'filename' and 'content'. For files, each error has a 'file' and the result has a 'file_map',
        because a line number alone does not say which line is meant. """
        logger.info("Starting assembly process...")
        # Clear previous state
        self.symbol_table = {}
        self.data_segment = bytearray()
        self.current_address = 0
        self.parsed_lines = []
        self.machine_code = [] # Stores integer words
        self.errors = []
        self.in_data_segment = False
        
        preprocessor = MipsPreprocessor()
        
        if isinstance(payload, str):
            files = [{'filename': None, 'content': payload}]
        else:
            files = payload
            
        processed_lines = preprocessor.preprocess(files)
        preprocessor_errors = [{"line": err.get("line", 0), "message": err["message"], "text": err.get("text", ""),
                                **({"file": err["file"]} if err.get("file") is not None else {})}
                               for err in preprocessor.errors]

        # Run Passes
        try:
            # Pass 1 is repeated with the previous symbol table so that pseudo-instructions whose
            # size depends on a (possibly forward-referenced) label are sized exactly.
            known_symbols = None
            for _ in range(6):
                self.first_pass(processed_lines, known_symbols)
                if known_symbols is not None and self.symbol_table == known_symbols:
                    break
                known_symbols = dict(self.symbol_table)
            self.errors = preprocessor_errors + self.errors
            # Don't stop completely on first pass errors, Pass 2 might find more useful context

            self.second_pass()
            # Errors might have occurred in Pass 1 or Pass 2

        except Exception as e:
            logger.error(f"Unexpected exception during assembly: {e}", exc_info=True)
            self._add_error(0, f"An unexpected internal error occurred during assembly: {e}", "")
            # Fall through to return errors

        # Format output regardless of errors (might have partial results)
        formatted_output = []
        for code in self.machine_code: # Iterate over generated integer codes
             opcode = (code >> 26) & 0x3F
             rs = (code >> 21) & 0x1F
             rt = (code >> 16) & 0x1F
             rd = (code >> 11) & 0x1F
             shamt = (code >> 6) & 0x1F
             funct = code & 0x3F
             imm = code & 0xFFFF
             addr = code & 0x03FFFFFF
             
             formatted_output.append({
                 "hex": f"0x{code:08x}",
                 "bin": f"{code:032b}",
                 "dec": str(code), # Unsigned decimal representation
                 "bit_fields": {
                     "opcode": opcode,
                     "rs": rs,
                     "rt": rt,
                     "rd": rd,
                     "shamt": shamt,
                     "funct": funct,
                     "imm": imm,
                     "addr": addr
                 }
             })

        hex_data = self.data_segment.hex()

        if self.errors:
             logger.warning(f"Assembly completed with {len(self.errors)} errors.")
        else:
             logger.info("Assembly successful.")

        result = {
            "machine_code": formatted_output,
            "errors": self.errors,
            "data_segment": hex_data,
            "address_map": self.address_to_line_map,
            "symbols": self.symbol_table,
            "entry_point": self._entry_point() if not self.errors else None,
        }
        if not isinstance(payload, str):
            result["file_map"] = self.address_to_file_map
        return result
