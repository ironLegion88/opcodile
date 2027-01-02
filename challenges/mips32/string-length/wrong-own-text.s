# fails: an empty text
.data
text: .asciiz "crocodile"
.text
    la    $a0, text
    move  $s0, $zero
next:
    lb    $t0, 0($a0)
    beq   $t0, $zero, done
    addiu $s0, $s0, 1
    addiu $a0, $a0, 1
    b     next
done:
