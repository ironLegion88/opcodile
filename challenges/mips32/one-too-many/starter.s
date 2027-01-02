# At the start $a0 holds the address of the first word, and $a1 how many words there are
# Counts in $s0 how many of them are 0
.text
    move  $s0, $zero
    move  $t0, $zero         # words looked at so far
next:
    bgt   $t0, $a1, done
    lw    $t1, 0($a0)
    bne   $t1, $zero, skip
    addiu $s0, $s0, 1
skip:
    addiu $a0, $a0, 4
    addiu $t0, $t0, 1
    b     next
done:
